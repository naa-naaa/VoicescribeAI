from fastapi import APIRouter, UploadFile, File, Form
from services.whisper_service import transcribe

router = APIRouter()


def normalize_language(value: str) -> str:
    raw = (value or 'en').strip().lower()
    mapping = {
        'ta': 'ta',
        'ta-in': 'ta',
        'tamil': 'ta',
        'en': 'en',
        'en-us': 'en',
        'english': 'en',
    }
    return mapping.get(raw, raw)

@router.post("/transcribe")
async def transcribe_audio(
    file: UploadFile = File(...),
    language: str = Form(default="en")
):
    audio_bytes = await file.read()
    normalized = normalize_language(language)
    try:
        result = transcribe(audio_bytes, language=normalized)
        return result
    except Exception as exc:
        return {
            "text": "",
            "language": normalized,
            "error": str(exc),
        }