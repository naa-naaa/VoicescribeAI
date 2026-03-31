from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
import os

load_dotenv(dotenv_path=os.path.join(os.path.dirname(__file__), '..', '.env'))

from routers import qp_parser, stt, figure_analysis, export, tts

app = FastAPI(title="VoiceScribe-AI Backend")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(qp_parser.router, prefix="/api")
app.include_router(stt.router,       prefix="/api")
app.include_router(figure_analysis.router, prefix="/api")
app.include_router(export.router,    prefix="/api")
app.include_router(tts.router,       prefix="/api")

@app.get("/")
def root():
    return {"status": "ARIA backend running"}
@app.get("/api/")
def api_root():
    return {"status": "ARIA backend running"}