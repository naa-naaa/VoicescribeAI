import whisper
import torch
import tempfile
import os
import shutil

try:
    import imageio_ffmpeg
except Exception:
    imageio_ffmpeg = None

_model = None
_loaded_device = None


def ensure_ffmpeg_available() -> None:
    """Ensure ffmpeg binary is available for Whisper's audio decode subprocess."""
    if imageio_ffmpeg is None:
        return

    try:
        ffmpeg_path = imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return

    if not ffmpeg_path:
        return

    ffmpeg_dir = os.path.dirname(ffmpeg_path)
    ffmpeg_cli = os.path.join(ffmpeg_dir, "ffmpeg.exe")

    # Whisper calls literal "ffmpeg"; imageio binary is versioned filename.
    if os.path.exists(ffmpeg_path) and not os.path.exists(ffmpeg_cli):
        try:
            shutil.copyfile(ffmpeg_path, ffmpeg_cli)
        except Exception:
            # If copy fails, PATH still includes ffmpeg_dir and caller may already have ffmpeg.
            pass

    path_env = os.environ.get("PATH", "")
    if ffmpeg_dir and ffmpeg_dir not in path_env:
        os.environ["PATH"] = ffmpeg_dir + os.pathsep + path_env

    os.environ.setdefault("FFMPEG_BINARY", ffmpeg_path)

def get_model():
    global _model, _loaded_device
    if _model is None:
        ensure_ffmpeg_available()
        device = os.getenv("WHISPER_DEVICE", "cpu")
        model_name = os.getenv("WHISPER_MODEL", "medium")
        try:
            print(f"Loading Whisper {model_name} on {device}...")
            _model = whisper.load_model(model_name, device=device)
            _loaded_device = device
            print(f"Whisper loaded on {_loaded_device}.")
        except Exception as exc:
            if device != "cpu":
                print(f"Whisper load failed on {device}: {exc}. Falling back to cpu...")
                _model = whisper.load_model(model_name, device="cpu")
                _loaded_device = "cpu"
                print("Whisper loaded on cpu.")
            else:
                raise
    return _model

def transcribe(audio_bytes: bytes, language: str = "en") -> dict:
    model = get_model()
    suffix = ".webm"
    with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
        tmp.write(audio_bytes)
        tmp_path = tmp.name
    try:
        try:
            result = model.transcribe(
                tmp_path,
                language=language,
                task="transcribe",
                fp16=torch.cuda.is_available() and _loaded_device == "cuda"
            )
        except Exception:
            # Fallback: let Whisper auto-detect language if strict language decode fails.
            result = model.transcribe(
                tmp_path,
                task="transcribe",
                fp16=torch.cuda.is_available() and _loaded_device == "cuda"
            )

        # If decode succeeds but text is empty, retry once with auto language detection.
        if not (result.get("text") or "").strip():
            result = model.transcribe(
                tmp_path,
                task="transcribe",
                fp16=torch.cuda.is_available() and _loaded_device == "cuda"
            )
        return {
            "text": result["text"].strip(),
            "language": result["language"]
        }
    finally:
        os.unlink(tmp_path)