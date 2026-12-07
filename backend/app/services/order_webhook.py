
import logging
import os
import time
from datetime import datetime

import httpx

from app.config import settings
from app.models import Order, OrderItem, User, Product

logger = logging.getLogger(__name__)


# ============================================================
# 1. SUCCESSFUL ORDER CONFIRMATION EMAIL
# ============================================================

def send_order_notification(
    db,
    order: Order,
    order_items: list[OrderItem],
) -> bool:

    """Send paid order confirmation through Google Apps Script."""

    if order.payment_status != "PAID":
        logger.warning(
            "Notification skipped for unpaid order %s",
            order.id,
        )
        return False

    if order.notification_status == "SENT":
        logger.info(
            "Notification already sent for order %s",
            order.id,
        )
        return True

    webhook_url = (
        os.getenv("GOOGLE_APPS_SCRIPT_URL") or ""
    ).strip()

    webhook_secret = (
        os.getenv("GOOGLE_APPS_SCRIPT_SECRET") or ""
    ).strip()

    try:
        customer = db.query(User).filter(
            User.id == order.user_id
        ).first()

        if not customer:
            raise ValueError("Customer not found")

        if not customer.email:
            raise ValueError("Customer email not found")

        if not webhook_url or not webhook_secret:
            raise ValueError(
                "Google Apps Script settings are missing"
            )

        payload = {
            "secret": webhook_secret,
            "action": "ORDER_CONFIRMATION",
            "order_id": str(order.id),
            "customer_name": customer.full_name or "Customer",
            "customer_email": customer.email,
            "total_amount": float(order.total),
        }

        last_error = None

        for attempt in range(1, 4):

            order.notification_attempts = (
                (order.notification_attempts or 0) + 1
            )
            db.commit()

            try:
                response = httpx.post(
                    webhook_url,
                    json=payload,
                    timeout=30.0,
                    follow_redirects=True,
                )

                response.raise_for_status()

                result = response.json()

                logger.info(
                    "Google Apps Script response: %s",
                    result,
                )

                if not result.get("success"):
                    raise RuntimeError(
                        result.get(
                            "message",
                            "Email sending failed",
                        )
                    )

                order.notification_status = "SENT"
                order.notification_last_error = None
                order.notification_sent_at = datetime.utcnow()

                db.commit()

                logger.info(
                    "Order confirmation email sent for order %s",
                    order.id,
                )

                return True

            except Exception as exc:

                last_error = str(exc)[:1000]

                logger.warning(
                    "Email attempt %s failed for order %s: %s",
                    attempt,
                    order.id,
                    last_error,
                )

                if attempt < 3:
                    time.sleep(attempt)

        order.notification_status = "FAILED"
        order.notification_last_error = (
            last_error or "Unknown email error"
        )

        db.commit()

        return False

    except Exception as exc:

        db.rollback()

        try:
            order.notification_status = "FAILED"
            order.notification_last_error = str(exc)[:1000]
            db.commit()

        except Exception:
            db.rollback()

        logger.exception(
            "Order confirmation email failed for order %s",
            order.id,
        )

        return False


# ============================================================
# 2. STOCK UPDATE SYNCHRONIZATION
# ============================================================

def send_stock_update(
    db,
    order: Order,
    order_items: list[OrderItem],
) -> bool:

    """
    Synchronize the remaining database stock to n8n.

    Stock has already been deducted by the backend.
    This function only sends the updated quantity.
    """

    if order.payment_status != "PAID":
        return False

    webhook_url = settings.N8N_STOCK_UPDATE_WEBHOOK_URL
    webhook_secret = settings.N8N_WEBHOOK_SECRET

    if not webhook_url or not webhook_secret:
        logger.warning(
            "Stock update webhook is not configured"
        )
        return False

    headers = {
        "X-TechLite-Webhook-Secret": webhook_secret,
    }

    all_successful = True

    for item in order_items:

        product = db.query(Product).filter(
            Product.id == item.product_id
        ).first()

        if not product:
            logger.warning(
                "Product %s not found for stock sync",
                item.product_id,
            )
            all_successful = False
            continue

        payload = {
            "event": "product.stock_updated",
            "event_id": (
                f"stock.updated:{order.id}:{product.id}"
            ),
            "order_id": order.id,
            "product_id": product.id,
            "product_name": product.name,
            "stock_quantity": product.stock_quantity,
        }

        headers["Idempotency-Key"] = (
            f"stock.updated:{order.id}:{product.id}"
        )

        try:
            response = httpx.post(
                webhook_url,
                json=payload,
                headers=headers,
                timeout=8.0,
            )

            response.raise_for_status()

            logger.info(
                "Stock synced for product %s: %s",
                product.id,
                product.stock_quantity,
            )

        except httpx.HTTPError:

            all_successful = False

            logger.exception(
                "Stock sync failed for product %s",
                product.id,
            )

        time.sleep(0.2)

    return all_successful


# ============================================================
# 3. PAYMENT FAILURE EMAIL
# ============================================================

def send_payment_event_email(
    db,
    order: Order,
    event_type: str,
    failure_reason: str = "",
) -> bool:

    """Send payment failure email through Google Apps Script."""

    allowed_events = {
        "PAYMENT_FAILED": "payment_failure_email_sent_at",
    }

    if event_type not in allowed_events:

        logger.error(
            "Unsupported payment email event: %s",
            event_type,
        )

        return False

    timestamp_column = allowed_events[event_type]

    if getattr(order, timestamp_column):

        logger.info(
            "Payment email already sent for order %s",
            order.id,
        )

        return True

    try:
        customer = db.query(User).filter(
            User.id == order.user_id
        ).first()

        if not customer or not customer.email:
            raise ValueError("Customer email not found")

        webhook_url = (
            os.getenv("GOOGLE_APPS_SCRIPT_URL") or ""
        ).strip()

        webhook_secret = (
            os.getenv("GOOGLE_APPS_SCRIPT_SECRET") or ""
        ).strip()

        if not webhook_url or not webhook_secret:
            raise ValueError(
                "Google Apps Script settings are missing"
            )

        payload = {
            "secret": webhook_secret,
            "event_type": event_type,
            "order_id": str(order.id),
            "customer_name": customer.full_name or "Customer",
            "customer_email": customer.email,
            "total_amount": float(order.total),
            "failure_reason": failure_reason,
        }

        response = httpx.post(
            webhook_url,
            json=payload,
            timeout=30.0,
            follow_redirects=True,
        )

        response.raise_for_status()

        result = response.json()

        logger.info(
            "Google Apps Script response: %s",
            result,
        )

        if not result.get("success"):
            raise RuntimeError(
                result.get(
                    "message",
                    "Payment email failed",
                )
            )

        setattr(
            order,
            timestamp_column,
            datetime.utcnow(),
        )

        db.commit()

        logger.info(
            "%s email sent for order %s",
            event_type,
            order.id,
        )

        return True

    except Exception:

        db.rollback()

        logger.exception(
            "%s email failed for order %s",
            event_type,
            order.id,
        )

        return False
