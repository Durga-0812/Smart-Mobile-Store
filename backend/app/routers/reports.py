import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

from sqlalchemy import func
from io import BytesIO
from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill, Alignment
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.platypus import SimpleDocTemplate, Table, TableStyle, Paragraph

from app.database import get_db
from app.models import User, Product, Order, OrderItem
from app.security import require_admin


router = APIRouter(
    prefix="/api/v1/admin/reports",
    tags=["Admin Reports"]
)


def get_report_data(report_type, db):
    if report_type == "products":
        records = db.query(Product).order_by(Product.name).all()

        headers = [
            "Product ID", "Product Name", "Category",
            "Price", "Stock", "Archived"
        ]

        rows = [
            [
                p.id, p.name, p.category,
                float(p.price), p.stock_quantity,
                "Yes" if p.is_archived else "No"
            ]
            for p in records
        ]

    elif report_type == "customers":
        records = (
            db.query(User)
            .filter(User.role != "ADMIN")
            .order_by(User.created_at.desc())
            .all()
        )

        headers = [
            "Customer ID", "Name", "Email",
            "Phone", "Registration Date"
        ]

        rows = [
            [
                u.id,
                u.full_name or "",
                u.email,
                u.phone or "",
                u.created_at.strftime("%d-%m-%Y")
                if u.created_at else ""
            ]
            for u in records
        ]

    elif report_type in ("orders", "sales"):
        query = db.query(Order).order_by(Order.created_at.desc())

        if report_type == "sales":
            query = query.filter(
                Order.payment_status.in_(
                    ["PAID", "PAID_STOCK_ISSUE"]
                ),
                Order.status != "CANCELLED"
            )

        records = query.all()

        headers = [
            "Order ID", "Customer ID", "Order Date",
            "Order Status", "Payment Status",
            "Subtotal", "Discount", "Tax",
            "Shipping", "Total"
        ]

        rows = [
            [
                o.id,
                o.user_id,
                o.created_at.strftime("%d-%m-%Y %H:%M")
                if o.created_at else "",
                o.status,
                o.payment_status,
                float(o.subtotal),
                float(o.discount),
                float(o.tax),
                float(o.shipping),
                float(o.total)
            ]
            for o in records
        ]

    else:
        raise HTTPException(
            status_code=404,
            detail="Report type not found"
        )

    return headers, rows


def create_excel(headers, rows, report_type):
    workbook = Workbook()
    sheet = workbook.active
    sheet.title = report_type.title()

    sheet.append(headers)

    for cell in sheet[1]:
        cell.font = Font(bold=True, color="FFFFFF")
        cell.fill = PatternFill(
            start_color="1F4E78",
            end_color="1F4E78",
            fill_type="solid"
        )
        cell.alignment = Alignment(horizontal="center")

    for row in rows:
        sheet.append(row)

    sheet.freeze_panes = "A2"
    sheet.auto_filter.ref = sheet.dimensions

    for column in sheet.columns:
        max_length = max(
            len(str(cell.value or ""))
            for cell in column
        )
        sheet.column_dimensions[
            column[0].column_letter
        ].width = min(max_length + 3, 35)

    output = BytesIO()
    workbook.save(output)
    output.seek(0)

    return output


def create_pdf(headers, rows, report_type):
    output = BytesIO()

    document = SimpleDocTemplate(
        output,
        pagesize=landscape(A4),
        rightMargin=25,
        leftMargin=25,
        topMargin=30,
        bottomMargin=30
    )

    styles = getSampleStyleSheet()

    elements = [
        Paragraph(
            f"Smart Mobile Store - {report_type.title()} Report",
            styles["Title"]
        ),
        Paragraph(
            f"Generated: {datetime.now().strftime('%d-%m-%Y %H:%M')}",
            styles["Normal"]
        )
    ]

    table_data = [headers]

    for row in rows:
        table_data.append([
            str(value) if value is not None else ""
            for value in row
        ])

    table = Table(
        table_data,
        repeatRows=1
    )

    table.setStyle(TableStyle([
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1F4E78")),
        ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
        ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
        ("FONTSIZE", (0, 0), (-1, -1), 7),
        ("GRID", (0, 0), (-1, -1), 0.4, colors.grey),
        ("ROWBACKGROUNDS", (0, 1), (-1, -1),
         [colors.white, colors.HexColor("#EAF2F8")]),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))

    elements.append(table)

    document.build(elements)
    output.seek(0)

    return output


@router.get("/{report_type}/excel")
def export_excel(
    report_type: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    headers, rows = get_report_data(report_type, db)

    output = create_excel(headers, rows, report_type)

    filename = f"{report_type}_report.xlsx"

    return StreamingResponse(
        output,
        media_type=(
            "application/vnd.openxmlformats-officedocument."
            "spreadsheetml.sheet"
        ),
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"'
        }
    )


@router.get("/{report_type}/pdf")
def export_pdf(
    report_type: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    headers, rows = get_report_data(report_type, db)

    output = create_pdf(headers, rows, report_type)

    filename = f"{report_type}_report.pdf"

    return StreamingResponse(
        output,
        media_type="application/pdf",
        headers={
            "Content-Disposition": f'attachment; filename="{filename}"'
        }
    )
@router.get("/{report_type}/chart")
def get_report_chart(
    report_type: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    from collections import defaultdict
    from io import BytesIO
    from matplotlib.ticker import FuncFormatter

    # Different visual design for each report
    fig, ax = plt.subplots(
        figsize=(11, 6),
        facecolor="#F4F7FB"
    )

    ax.set_facecolor("#FFFFFF")

    # Common styling
    ax.spines["top"].set_visible(False)
    ax.spines["right"].set_visible(False)
    ax.spines["left"].set_color("#E2E8F0")
    ax.spines["bottom"].set_color("#E2E8F0")

    # ==========================================
    # 1. PRODUCTS - HORIZONTAL MULTICOLOR CHART
    # ==========================================

    if report_type == "products":

        products = db.query(Product).filter(
            Product.is_archived == False
        ).all()

        category_stock = defaultdict(int)

        for product in products:
            category = product.category or "Uncategorized"
            category_stock[category] += product.stock_quantity or 0

        if category_stock:

            sorted_data = sorted(
                category_stock.items(),
                key=lambda item: item[1]
            )

            categories = [item[0] for item in sorted_data]
            values = [item[1] for item in sorted_data]

            colors_list = [
                "#6366F1",
                "#06B6D4",
                "#10B981",
                "#F59E0B",
                "#EC4899",
                "#8B5CF6",
                "#14B8A6",
                "#F97316",
                "#3B82F6",
                "#84CC16"
            ]

            bars = ax.barh(
                categories,
                values,
                color=[
                    colors_list[i % len(colors_list)]
                    for i in range(len(categories))
                ],
                height=0.58,
                edgecolor="white",
                linewidth=1.5
            )

            ax.bar_label(
                bars,
                padding=7,
                fontsize=10,
                fontweight="bold",
                color="#334155"
            )

            ax.set_title(
                "Product Stock by Category",
                fontsize=16,
                fontweight="bold",
                color="#1E293B",
                pad=20
            )

            ax.set_xlabel(
                "Available Stock",
                fontsize=11,
                color="#64748B"
            )

            ax.grid(
                axis="x",
                linestyle="--",
                alpha=0.2
            )

            ax.set_axisbelow(True)
            ax.invert_yaxis()

        else:
            ax.text(
                0.5, 0.5,
                "No product data available",
                ha="center",
                va="center"
            )

    # ==========================================
    # 2. CUSTOMERS - AREA LINE CHART
    # ==========================================

    elif report_type == "customers":

        customers = db.query(User).filter(
            User.role != "ADMIN"
        ).all()

        monthly = defaultdict(int)

        for customer in customers:
            if customer.created_at:
                month = customer.created_at.strftime("%Y-%m")
                monthly[month] += 1

        months = sorted(monthly)

        if months:

            values = [monthly[m] for m in months]
            x = list(range(len(months)))

            ax.fill_between(
                x,
                values,
                color="#A78BFA",
                alpha=0.22
            )

            ax.plot(
                x,
                values,
                color="#7C3AED",
                linewidth=3,
                marker="o",
                markersize=9,
                markerfacecolor="#FFFFFF",
                markeredgewidth=3,
                markeredgecolor="#7C3AED"
            )

            for i, value in enumerate(values):
                ax.annotate(
                    str(value),
                    (i, value),
                    textcoords="offset points",
                    xytext=(0, 12),
                    ha="center",
                    fontsize=10,
                    fontweight="bold",
                    color="#6D28D9"
                )

            ax.set_xticks(x)
            ax.set_xticklabels(
                months,
                rotation=25,
                ha="right"
            )

            ax.set_title(
                "Monthly Customer Registrations",
                fontsize=16,
                fontweight="bold",
                color="#1E293B",
                pad=20
            )

            ax.set_ylabel(
                "New Customers",
                fontsize=11,
                color="#64748B"
            )

            ax.grid(
                axis="y",
                linestyle="--",
                alpha=0.2
            )

            ax.set_axisbelow(True)

        else:
            ax.text(
                0.5, 0.5,
                "No customer data available",
                ha="center",
                va="center"
            )

    # ==========================================
    # 3. ORDERS - DOUGHNUT CHART
    # ==========================================

    elif report_type == "orders":

        orders = db.query(Order).all()

        statuses = defaultdict(int)

        for order in orders:
            statuses[order.status or "Unknown"] += 1

        if statuses:

            labels = list(statuses.keys())
            values = list(statuses.values())

            order_colors = [
                "#6366F1",
                "#F59E0B",
                "#10B981",
                "#06B6D4",
                "#EC4899",
                "#EF4444",
                "#8B5CF6"
            ]

            wedges, texts, autotexts = ax.pie(
                values,
                labels=None,
                colors=[
                    order_colors[i % len(order_colors)]
                    for i in range(len(values))
                ],
                startangle=90,
                counterclock=False,
                autopct="%1.1f%%",
                pctdistance=0.78,
                wedgeprops={
                    "width": 0.42,
                    "edgecolor": "white",
                    "linewidth": 3
                },
                textprops={
                    "fontsize": 10,
                    "fontweight": "bold",
                    "color": "#FFFFFF"
                }
            )

            for text in autotexts:
                text.set_color("#FFFFFF")
                text.set_fontsize(10)
                text.set_fontweight("bold")

            total_orders = sum(values)

            ax.text(
                0,
                0,
                f"{total_orders}\nTotal Orders",
                ha="center",
                va="center",
                fontsize=15,
                fontweight="bold",
                color="#1E293B"
            )

            ax.legend(
                wedges,
                [
                    f"{label} ({value})"
                    for label, value in zip(labels, values)
                ],
                title="Order Status",
                loc="center left",
                bbox_to_anchor=(1.0, 0.5),
                frameon=False,
                fontsize=10
            )

            ax.set_title(
                "Order Status Distribution",
                fontsize=16,
                fontweight="bold",
                color="#1E293B",
                pad=20
            )

        else:
            ax.text(
                0.5, 0.5,
                "No order data available",
                ha="center",
                va="center"
            )

    # ==========================================
    # 4. SALES - REVENUE AREA CHART
    # ==========================================

    elif report_type == "sales":

        orders = db.query(Order).filter(
            Order.payment_status.in_(
                ["PAID", "PAID_STOCK_ISSUE"]
            ),
            Order.status != "CANCELLED"
        ).all()

        monthly = defaultdict(float)

        for order in orders:
            if order.created_at:
                month = order.created_at.strftime("%Y-%m")
                monthly[month] += float(order.total or 0)

        months = sorted(monthly)

        if months:

            values = [monthly[m] for m in months]
            x = list(range(len(months)))

            ax.fill_between(
                x,
                values,
                color="#F97316",
                alpha=0.18
            )

            ax.plot(
                x,
                values,
                color="#EA580C",
                linewidth=3.5,
                marker="D",
                markersize=7,
                markerfacecolor="#FFFFFF",
                markeredgewidth=2,
                markeredgecolor="#EA580C"
            )

            for i, value in enumerate(values):
                ax.annotate(
                    f"₹{value:,.0f}",
                    (i, value),
                    textcoords="offset points",
                    xytext=(0, 13),
                    ha="center",
                    fontsize=9,
                    fontweight="bold",
                    color="#C2410C"
                )

            ax.set_xticks(x)
            ax.set_xticklabels(
                months,
                rotation=25,
                ha="right"
            )

            ax.yaxis.set_major_formatter(
                FuncFormatter(
                    lambda value, position: f"₹{value:,.0f}"
                )
            )

            ax.set_title(
                "Monthly Sales Revenue",
                fontsize=16,
                fontweight="bold",
                color="#1E293B",
                pad=20
            )

            ax.set_ylabel(
                "Revenue (₹)",
                fontsize=11,
                color="#64748B"
            )

            ax.grid(
                axis="y",
                linestyle="--",
                alpha=0.2
            )

            ax.set_axisbelow(True)

        else:
            ax.text(
                0.5, 0.5,
                "No sales data available",
                ha="center",
                va="center"
            )

    else:

        plt.close(fig)

        raise HTTPException(
            status_code=404,
            detail="Invalid report type"
        )

    # Final layout
    fig.tight_layout(pad=2.5)

    output = BytesIO()

    fig.savefig(
        output,
        format="png",
        dpi=160,
        bbox_inches="tight",
        facecolor=fig.get_facecolor()
    )

    plt.close(fig)

    output.seek(0)

    return StreamingResponse(
        output,
        media_type="image/png"
    )