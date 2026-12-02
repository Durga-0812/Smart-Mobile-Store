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
    from datetime import datetime
    from io import BytesIO

    fig, ax = plt.subplots(figsize=(10, 5))

    # PRODUCTS: Stock by category
    if report_type == "products":
        products = db.query(Product).filter(
            Product.is_archived == False
        ).all()

        category_stock = defaultdict(int)

        for product in products:
            category = product.category or "Uncategorized"
            category_stock[category] += product.stock_quantity or 0

        if category_stock:
            ax.bar(
                category_stock.keys(),
                category_stock.values()
            )
            ax.set_title("Product Stock by Category")
            ax.set_xlabel("Category")
            ax.set_ylabel("Available Stock")
            ax.tick_params(axis="x", rotation=30)
        else:
            ax.text(0.5, 0.5, "No product data available",
                    ha="center", va="center")

    # CUSTOMERS: Monthly registrations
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
            ax.plot(
                months,
                [monthly[m] for m in months],
                marker="o"
            )
            ax.set_title("Monthly Customer Registrations")
            ax.set_xlabel("Month")
            ax.set_ylabel("New Customers")
            ax.tick_params(axis="x", rotation=30)
        else:
            ax.text(0.5, 0.5, "No customer data available",
                    ha="center", va="center")

    # ORDERS: Order status distribution
    elif report_type == "orders":
        orders = db.query(Order).all()
        statuses = defaultdict(int)

        for order in orders:
            statuses[order.status or "Unknown"] += 1

        if statuses:
            ax.bar(statuses.keys(), statuses.values())
            ax.set_title("Order Status Distribution")
            ax.set_xlabel("Order Status")
            ax.set_ylabel("Number of Orders")
        else:
            ax.text(0.5, 0.5, "No order data available",
                    ha="center", va="center")

    # SALES: Monthly paid revenue
    elif report_type == "sales":
        orders = db.query(Order).filter(
            Order.payment_status.in_(["PAID", "PAID_STOCK_ISSUE"]),
            Order.status != "CANCELLED"
        ).all()

        monthly = defaultdict(float)

        for order in orders:
            if order.created_at:
                month = order.created_at.strftime("%Y-%m")
                monthly[month] += float(order.total or 0)

        months = sorted(monthly)

        if months:
            ax.plot(
                months,
                [monthly[m] for m in months],
                marker="o"
            )
            ax.set_title("Monthly Sales Revenue")
            ax.set_xlabel("Month")
            ax.set_ylabel("Revenue (₹)")
            ax.tick_params(axis="x", rotation=30)
        else:
            ax.text(0.5, 0.5, "No sales data available",
                    ha="center", va="center")

    else:
        plt.close(fig)
        raise HTTPException(
            status_code=404,
            detail="Invalid report type"
        )

    ax.grid(axis="y", alpha=0.3)
    fig.tight_layout()

    output = BytesIO()
    fig.savefig(output, format="png", dpi=120)
    plt.close(fig)

    output.seek(0)

    return StreamingResponse(
        output,
        media_type="image/png"
    )