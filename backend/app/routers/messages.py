import os
import httpx
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db

from app.models import StoreMessage, User
from app.schemas import MessageCreate, MessageResponse
from app.security import require_admin
from app.services.admin_notifications import create_admin_notification


router = APIRouter(
    prefix="/api/v1/messages",
    tags=["Messages"]
)


class MessageReply(BaseModel):
    reply: str = Field(min_length=2, max_length=5000)


# Customers can submit messages without logging in.
@router.post(
    "/",
    response_model=MessageResponse,
    status_code=status.HTTP_201_CREATED
)
def create_message(
    payload: MessageCreate,
    db: Session = Depends(get_db)
):
    new_message = StoreMessage(
        name=payload.name.strip(),
        email=str(payload.email).strip().lower(),
        subject=payload.subject.strip(),
        message=payload.message.strip()
    )

    db.add(new_message)
    db.flush()

    create_admin_notification(
        db=db,
        notification_type="MESSAGE",
        title="New Contact Message",
        message=(
            f"{new_message.name} sent a message: "
            f"{new_message.subject}"
        ),
        related_type="MESSAGE",
        related_id=new_message.id,
    )

    db.commit()
    db.refresh(new_message)

    return new_message


# Only admins can view customer messages.
@router.get("/", response_model=list[MessageResponse])
def get_messages(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    return (
        db.query(StoreMessage)
        .order_by(StoreMessage.created_at.desc())
        .all()
    )


# Admin can mark a message as read or unread.
@router.patch("/{message_id}/read", response_model=MessageResponse)
def update_message_read_status(
    message_id: str,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    message = (
        db.query(StoreMessage)
        .filter(StoreMessage.id == message_id)
        .first()
    )

    if message is None:
        raise HTTPException(
            status_code=404,
            detail="Message not found."
        )

    message.is_read = not message.is_read

    db.commit()
    db.refresh(message)

    return message


# Admin can reply to a customer through Google Apps Script.
@router.post("/{message_id}/reply")
def reply_to_message(
    message_id: str,
    payload: MessageReply,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin)
):
    message = (
        db.query(StoreMessage)
        .filter(StoreMessage.id == message_id)
        .first()
    )

    if message is None:
        raise HTTPException(
            status_code=404,
            detail="Message not found."
        )

    webhook_url = (
        os.getenv("GOOGLE_APPS_SCRIPT_REPLY_URL") or ""
    ).strip()

    webhook_secret = (
        os.getenv("GOOGLE_APPS_SCRIPT_SECRET") or ""
    ).strip()

    if not webhook_url or not webhook_secret:
        raise HTTPException(
            status_code=500,
            detail="Google Apps Script settings are missing."
        )

    email_text = (
        f"Hello {message.name},\n\n"
        f"{payload.reply.strip()}\n\n"
        "Regards,\n"
        "Smart Mobile Store Support Team"
    )

    email_payload = {
        "secret": webhook_secret,
        "action": "ADMIN_REPLY",
        "to": message.email,
        "subject": f"Re: {message.subject}",
        "message": email_text
    }

    try:
        response = httpx.post(
            webhook_url,
            json=email_payload,
            timeout=30.0,
            follow_redirects=True
        )

        response.raise_for_status()

        result = response.json()

        if not result.get("success"):
            raise RuntimeError(result.get("message", "Email sending failed"))

        print("ADMIN REPLY RESULT:", result, flush=True)

    except Exception as e:
        print("ADMIN REPLY ERROR:", type(e).__name__, str(e), flush=True)

        raise HTTPException(
            status_code=500,
            detail="Unable to send reply email."
        )

    return {
        "message": "Reply sent successfully.",
        "recipient": message.email
    }