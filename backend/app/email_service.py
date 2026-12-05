import os
import httpx
import smtplib
from email.message import EmailMessage
from app.config import settings

RESEND_API_URL = "https://api.resend.com/emails"


# Existing Resend email function
def send_email(to: str, subject: str, text: str):
    api_key = os.getenv("RESEND_API_KEY")

    if not api_key:
        raise RuntimeError("Resend API key is not configured.")

    payload = {
        "from": "TechLite Support <support@techlitstore.com>",
        "to": [to],
        "subject": subject,
        "text": text,
    }

    headers = {
        "Authorization": f"Bearer {api_key}",
        "Content-Type": "application/json",
    }

    try:
        response = httpx.post(
            RESEND_API_URL,
            json=payload,
            headers=headers,
            timeout=30,
        )

        if response.is_error:
            raise RuntimeError(
                f"Resend API error {response.status_code}: {response.text}"
            )

        return {
            "status": "sent",
            "to": to,
            "provider": "Resend",
        }

    except httpx.HTTPError as error:
        raise RuntimeError(
            f"Resend email delivery failed: {error}"
        ) from error


# Gmail SMTP function for admin customer replies
def send_gmail_smtp_email(to: str, subject: str, text: str):
    if not settings.SMTP_EMAIL or not settings.SMTP_PASSWORD:
        raise RuntimeError("Gmail SMTP credentials are not configured.")

    email_message = EmailMessage()
    email_message["From"] = settings.SMTP_EMAIL
    email_message["To"] = to
    email_message["Subject"] = subject
    email_message.set_content(text)

    try:
        with smtplib.SMTP_SSL(
            settings.SMTP_HOST,
            settings.SMTP_PORT,
            timeout=30,
        ) as server:
            server.login(
                settings.SMTP_EMAIL,
                settings.SMTP_PASSWORD,
            )
            server.send_message(email_message)

        return {
            "status": "sent",
            "to": to,
            "provider": "Gmail SMTP",
        }

    except Exception as error:
        raise RuntimeError(
            f"Gmail SMTP delivery failed: {type(error).__name__}: {error}"
        ) from error