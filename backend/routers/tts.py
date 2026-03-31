from io import BytesIO

from fastapi import APIRouter, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

try:
    from gtts import gTTS
except Exception:
    gTTS = None

router = APIRouter()


class TTSRequest(BaseModel):
    text: str
    language: str = "ta"


@router.get("/tts-test")
def tts_test():
    return {"status": "tts ready", "engine": "gtts" if gTTS else "unavailable"}


@router.post("/tts-speak")
def tts_speak(payload: TTSRequest):
    if gTTS is None:
        raise HTTPException(status_code=503, detail="TTS engine unavailable. Install gTTS in backend environment.")

    text = (payload.text or "").strip()
    if not text:
        raise HTTPException(status_code=400, detail="Text is required for speech synthesis.")

    raw_lang = (payload.language or "ta").strip().lower()
    lang = "ta" if raw_lang.startswith("ta") else "en"

    try:
        buffer = BytesIO()
        tts = gTTS(text=text, lang=lang, slow=False)
        tts.write_to_fp(buffer)
        buffer.seek(0)
        return StreamingResponse(buffer, media_type="audio/mpeg")
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"TTS synthesis failed: {exc}")