from fastapi import APIRouter
from fastapi.responses import PlainTextResponse, Response
from pydantic import BaseModel
from typing import Optional
import datetime
import io

router = APIRouter()

class ExportRequest(BaseModel):
    candidateName: str
    examName: Optional[str] = ''
    questions: list
    answers: dict
    language: Optional[str] = 'en'
    timeElapsed: Optional[int] = 0
    format: Optional[str] = 'txt'


def build_transcript_lines(body: ExportRequest) -> list[str]:
    now = datetime.datetime.now().strftime("%d %B %Y, %I:%M %p")
    elapsed_min = body.timeElapsed // 60

    lines = [
        "VOICESCRIBE-AI - ANSWER TRANSCRIPT",
        "=" * 50,
        f"Candidate  : {body.candidateName}",
        f"Examination: {body.examName}",
        f"Date       : {now}",
        f"Language   : {'Tamil' if body.language == 'ta' else 'English'}",
        f"Time taken : {elapsed_min} minutes",
        "=" * 50,
        ""
    ]

    for q in body.questions:
        qid = str(q['id'])
        answer_obj = body.answers.get(qid, {})
        answer_text = answer_obj.get('text', '').strip() if isinstance(answer_obj, dict) else ''

        lines.append(f"Question {q['number']}:")
        lines.append(q['text'])
        lines.append("")

        if q.get('sub_parts'):
            for sp in q['sub_parts']:
                sp_answer = answer_obj.get('subParts', {}).get(sp['id'], '') if isinstance(answer_obj, dict) else ''
                lines.append(f"  Part {sp['label']}: {sp['text']}")
                lines.append(f"  Answer: {sp_answer if sp_answer else '[No answer provided]'}")
                lines.append("")
        else:
            if answer_text:
                if q.get('is_draw_question'):
                    lines.append(f"[Verbal description]: {answer_text}")
                else:
                    lines.append(f"Answer: {answer_text}")
            else:
                lines.append("[No answer provided]")

        lines.append("-" * 50)
        lines.append("")

    lines.append("END OF TRANSCRIPT")
    return lines


def build_pdf_bytes(lines: list[str]) -> bytes:
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.pdfgen import canvas
    except Exception:
        return b''

    buffer = io.BytesIO()
    c = canvas.Canvas(buffer, pagesize=A4)
    width, height = A4
    x = 40
    y = height - 40
    line_height = 14

    for line in lines:
        if y <= 40:
            c.showPage()
            y = height - 40
        c.drawString(x, y, str(line)[:140])
        y -= line_height

    c.save()
    pdf = buffer.getvalue()
    buffer.close()
    return pdf

@router.post("/export")
async def export_answers(body: ExportRequest):
    lines = build_transcript_lines(body)
    content = "\n".join(lines)

    if (body.format or 'txt').lower() == 'pdf':
        pdf_bytes = build_pdf_bytes(lines)
        if pdf_bytes:
            return Response(
                content=pdf_bytes,
                media_type='application/pdf',
                headers={
                    "X-Export-Format": "pdf",
                    "Content-Disposition": f'attachment; filename="VoiceScribe_{body.candidateName}.pdf"'
                }
            )

    return PlainTextResponse(
        content=content,
        headers={
            "X-Export-Format": "txt",
            "Content-Disposition": f'attachment; filename="VoiceScribe_{body.candidateName}.txt"'
        }
    )