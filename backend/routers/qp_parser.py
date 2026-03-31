from fastapi import APIRouter, UploadFile, File, Form, HTTPException
from pydantic import BaseModel
import re
import os

router = APIRouter()

class TextInput(BaseModel):
    text: str


SECTION_TITLE_PATTERN = re.compile(
    r'^\s*section\s*[\-–:]?\s*([a-z0-9]+)\b',
    re.IGNORECASE
)


# ─────────────────────────────────────────────
# DURATION EXTRACTOR
# ─────────────────────────────────────────────

def extract_duration(text: str) -> int:
    text_lower = text.lower().replace('\r', '\n')
    header_lines = [ln.strip() for ln in text_lower.split('\n')[:80] if ln.strip()]
    header_text = '\n'.join(header_lines)

    time_context = r'(?:time\s+allowed|exam\s+time|duration|time\s*:)'
    pattern_h_m = re.compile(
        rf'{time_context}[^\n]{{0,40}}?(\d{{1,2}})\s*(?:h|hr|hrs|hour|hours)\s*(?:and)?\s*(\d{{1,2}})\s*(?:m|min|mins|minute|minutes)',
        re.IGNORECASE
    )
    pattern_h_only = re.compile(
        rf'{time_context}[^\n]{{0,40}}?(\d{{1,2}})\s*(?:h|hr|hrs|hour|hours)\b',
        re.IGNORECASE
    )
    pattern_min_only = re.compile(
        rf'{time_context}[^\n]{{0,40}}?(\d{{2,3}})\s*(?:m|min|mins|minute|minutes)\b',
        re.IGNORECASE
    )
    pattern_clock = re.compile(
        rf'{time_context}[^\n]{{0,20}}?(\d{{1,2}})\s*[:.]\s*(\d{{2}})\b',
        re.IGNORECASE
    )

    m = pattern_h_m.search(header_text)
    if m:
        hours = int(m.group(1))
        minutes = int(m.group(2))
        total = hours * 3600 + minutes * 60
        if 30 * 60 <= total <= 8 * 3600:
            return total

    m = pattern_h_only.search(header_text)
    if m:
        hours = int(m.group(1))
        if 1 <= hours <= 8:
            return hours * 3600

    m = pattern_min_only.search(header_text)
    if m:
        minutes = int(m.group(1))
        if 30 <= minutes <= 480:
            return minutes * 60

    m = pattern_clock.search(header_text)
    if m:
        hours = int(m.group(1))
        minutes = int(m.group(2))
        total = hours * 3600 + minutes * 60
        if 30 * 60 <= total <= 8 * 3600:
            return total

    return 0


# ─────────────────────────────────────────────
# QUESTION PAPER SECTION DETECTOR
# ─────────────────────────────────────────────

PREAMBLE_STOPWORDS = [
    'general instruction',
    'read the instruction',
    'all question',
    'this question paper',
    'maximum marks',
    'attempt all',
    'section –',
    'section:',
    'reading skills',
    'writing skills',
    'literature textbook',
    'grammar',
]

SECTION_HEADER_PATTERN = re.compile(
    r'^\s*section\s*[–\-:]?\s*[a-e]\b', re.IGNORECASE)

REAL_QUESTION_PATTERN = re.compile(
    r'^(\d{1,2})[\.)\s]\s+(?!(?:this|the|read|answer|attempt|all|fill|complete|select|choose|identify|report|based|from|any|both|given|according))',
    re.IGNORECASE
)


def find_real_question_start(lines: list[str]) -> int:
    """
    Find the line index where real exam questions begin.
    Skips general instructions, section headers, and preamble.
    Returns the index of the line that starts Question 1.
    """

    # Step 1: Find all candidate "1." positions
    candidate_positions = []
    for i, line in enumerate(lines):
        stripped = line.strip()
        if re.match(r'^1[\.\)]\s+\S', stripped):
            candidate_positions.append(i)

    if not candidate_positions:
        return 0

    if len(candidate_positions) == 1:
        return candidate_positions[0]

    # Step 2: Multiple "1." found — the real one comes AFTER
    # a section header OR after preamble block ends
    # Check each candidate: does it follow a SECTION header?
    for pos in candidate_positions:
        # Look backwards up to 20 lines for a section header
        start = max(0, pos - 20)
        window = lines[start:pos]
        for wline in reversed(window):
            if SECTION_HEADER_PATTERN.match(wline.strip()):
                return pos
            # If we hit another preamble stopword, this candidate is in preamble
            wl = wline.strip().lower()
            if any(sw in wl for sw in PREAMBLE_STOPWORDS):
                break

    # Step 3: Take the LAST "1." occurrence — most likely the real questions
    # after all preamble is done
    return candidate_positions[-1]


def strip_preamble(text: str) -> tuple:
    lines = text.split('\n')
    start_idx = find_real_question_start(lines)
    preamble = '\n'.join(lines[:start_idx])
    questions_text = '\n'.join(lines[start_idx:])
    return preamble, questions_text


def normalize_raw_text(text: str) -> str:
    text = text.replace('\r\n', '\n').replace('\r', '\n')
    # Split inline numbered questions like "1. ... 2. ... 3. ..."
    # Also handle comma/semicolon separators: "1....,2....;3...."
    text = re.sub(
        r'[,;]+\s*(?=(?:Q\.?\s*)?\d{1,2}[\.)]\s*)',
        '\n',
        text
    )
    text = re.sub(
        r'(?<!\n)\s+(?=(?:Q\.?\s*)?\d{1,2}[\.)]\s*)',
        '\n',
        text
    )
    # Clean accidental duplicate blank lines from aggressive splitting.
    text = re.sub(r'\n{3,}', '\n\n', text)
    return text


def extract_numbered_segments(text: str) -> list[tuple[int, str]]:
    """Fallback extractor that finds question segments by numeric markers anywhere in text."""
    pattern = re.compile(r'(?<!\d)(\d{1,2})[\.)]\s*', re.IGNORECASE)
    matches = list(pattern.finditer(text))
    if len(matches) < 2:
        return []

    segments: list[tuple[int, str]] = []
    for idx, m in enumerate(matches):
        num = int(m.group(1))
        start = m.end()
        end = matches[idx + 1].start() if idx + 1 < len(matches) else len(text)
        body = text[start:end].strip(' \n\t,;')
        if body:
            segments.append((num, body))

    return segments


def extract_instruction_lines(preamble_text: str) -> list[str]:
    lines = [ln.strip() for ln in preamble_text.split('\n') if ln.strip()]
    if not lines:
        return []

    out = []
    for line in lines:
        low = line.lower()
        if any(k in low for k in [
            'instruction', 'compulsory', 'attempt', 'choose', 'answer all',
            'read carefully', 'time allowed', 'maximum marks', 'divided into', 'section'
        ]):
            out.append(line)
            continue
        if re.match(r'^\d+[\.)]\s+', line):
            out.append(line)
    return out[:12]


def extract_captions(text: str) -> dict:
    """
    Extract image captions and figure descriptions from text.
    Returns a dict mapping question numbers to caption information.
    """
    captions = {}
    
    # Pattern for captions like "Figure 1:", "Figure 5.1:", "Fig. 3.2 Cross-section of a leaf"
    caption_pattern = re.compile(
        r'(?:figure|fig\.?)\s*[\d.]+\s*(?::|–|-)\s*([^.\n]+(?:\.[^.\n]+)?)',
        re.IGNORECASE
    )
    
    matches = caption_pattern.finditer(text)
    for match in matches:
        caption_text = match.group(1).strip()
        if caption_text and len(caption_text) > 3:
            # Try to find which question this caption belongs to
            # Look backwards in text for question number
            start_pos = match.start()
            before_caption = text[max(0, start_pos - 500):start_pos]
            q_pattern = re.compile(r'(\d{1,2})\s*[\.)]\s*')
            q_matches = list(q_pattern.finditer(before_caption))
            if q_matches:
                q_num = q_matches[-1].group(1)
                captions[q_num] = caption_text
    
    return captions


def build_sections_summary(questions: list[dict]) -> list[dict]:
    sections = []
    for q in questions:
        sec = q.get('section') or 'General'
        if not sections or sections[-1]['name'] != sec:
            sections.append({
                'name': sec,
                'start_question': q['number'],
                'end_question': q['number'],
                'count': 1,
            })
        else:
            sections[-1]['end_question'] = q['number']
            sections[-1]['count'] += 1
    return sections


# ─────────────────────────────────────────────
# QUESTION BODY HELPERS
# ─────────────────────────────────────────────

def is_draw_question(text: str) -> bool:
    keywords = [
        'draw a', 'draw and', 'draw the', 'draw neat',
        'draw labelled', 'sketch', 'illustrate',
        'label a diagram', 'show with a diagram',
    ]
    t = text.lower()
    return any(k in t for k in keywords)


def has_figure_reference(text: str) -> bool:
    keywords = [
        'refer to figure', 'refer to the figure',
        'refer to diagram', 'see figure', 'see diagram',
        'figure below', 'diagram below',
        'circuit below', 'graph below',
        'the following figure', 'the following diagram',
        'given figure', 'given diagram', 'using the figure',
        'use the diagram', 'venn', 'venn diagram',
    ]
    t = text.lower()
    return any(k in t for k in keywords)


def extract_marks(text: str):
    m = re.search(r'[\(\[]\s*(\d+)\s*(?:marks?)?\s*[\)\]]', text)
    if m:
        return int(m.group(1))
    # Also catch trailing number like "  10" at end of question header line
    m2 = re.search(r'\b(\d{1,2})\s*$', text.split('\n')[0])
    if m2:
        val = int(m2.group(1))
        if 1 <= val <= 20:
            return val
    return None


def parse_sub_parts(q_body: str, q_num: int) -> list:
    """Parse sub-parts like (a), (b), (i), (ii), A., B. etc."""
    sub_pattern = re.compile(
        r'(?:^|\n)[ \t]*[\(\[]([a-zA-Z]{1,3}|[ivxIVX]{1,4})[\)\]][ \t]+',
        re.MULTILINE
    )
    parts = re.split(sub_pattern, q_body)
    sub_parts = []
    if len(parts) < 3:
        return sub_parts

    j = 1
    while j < len(parts) - 1:
        label = parts[j].strip()
        body = parts[j + 1].strip() if j + 1 < len(parts) else ''
        if body and len(label) <= 5 and len(body) >= 5:
            sub_parts.append({
                "id": f"{q_num}{label}",
                "label": label,
                "text": body[:600],
                "has_figure": has_figure_reference(body),
                "is_draw_question": is_draw_question(body),
            })
        j += 2
    return sub_parts


INSTRUCTION_PATTERNS = [
    'all questions are compulsory',
    'this question paper comprises',
    'read the following',
    'attempt any',
    'choose any',
    'answer any',
    'general instructions',
    'maximum marks',
    'time allowed',
    'tick the correct',
    'fill in the blanks',
]


def is_instruction_text(text: str) -> bool:
    t = re.sub(r'\s+', ' ', text.strip().lower())
    if not t:
        return True
    if len(t) <= 220 and any(p in t for p in INSTRUCTION_PATTERNS):
        return True
    if t.startswith('section ') and len(t) < 80:
        return True
    return False


def normalize_question_key(text: str) -> str:
    key = re.sub(r'\s+', ' ', text.strip().lower())
    # Keep Unicode letters and digits so non-English questions remain distinct.
    key = re.sub(r'[^\w ]+', '', key, flags=re.UNICODE)
    return key[:180]


# ─────────────────────────────────────────────
# MAIN PARSER
# ─────────────────────────────────────────────

def parse_questions(text: str) -> list:
    text = normalize_raw_text(text)

    # Remove page headers/footers (repeated lines like "Please note that...")
    lines = text.split('\n')
    line_freq = {}
    for l in lines:
        stripped = l.strip()
        if len(stripped) > 20:
            line_freq[stripped] = line_freq.get(stripped, 0) + 1
    # Remove lines that appear 3+ times (headers/footers)
    cleaned_lines = [
        l for l in lines
        if line_freq.get(l.strip(), 0) < 3
    ]
    text = '\n'.join(cleaned_lines)

    # Strip preamble
    _, questions_text = strip_preamble(text)

    start_pattern = re.compile(
        r'^\s*(?:q\.?\s*)?(\d{1,2})[\.)]\s*(.*)$',
        re.IGNORECASE
    )

    raw_questions = []
    current_num = None
    current_lines = []
    current_section = 'General'
    current_question_section = current_section

    for line in questions_text.split('\n'):
        stripped = line.strip()

        if not stripped:
            if current_num is not None:
                current_lines.append('')
            continue

        sm = SECTION_TITLE_PATTERN.match(stripped)
        if sm:
            token = sm.group(1).upper()
            current_section = f'Section {token}'
            continue

        if SECTION_HEADER_PATTERN.match(stripped):
            continue

        m = start_pattern.match(stripped)
        if m:
            if current_num is not None:
                body = '\n'.join(current_lines).strip()
                if body:
                    raw_questions.append((current_num, body, current_question_section))

            current_num = int(m.group(1))
            current_question_section = current_section
            first_body = m.group(2).strip()
            current_lines = [first_body] if first_body else []
            continue

        if current_num is not None:
            current_lines.append(stripped)

    if current_num is not None:
        body = '\n'.join(current_lines).strip()
        if body:
            raw_questions.append((current_num, body, current_question_section))

    if not raw_questions:
        fallback = questions_text.strip()
        if fallback and not is_instruction_text(fallback):
            return [{
                "id": 1,
                "number": "1",
                "source_number": "1",
                "text": fallback[:1500],
                "sub_parts": [],
                "has_figure": has_figure_reference(fallback),
                "is_draw_question": is_draw_question(fallback),
                "marks": extract_marks(fallback),
            }]
        return []

    if len(raw_questions) == 1:
        inline_segments = extract_numbered_segments(questions_text)
        if len(inline_segments) >= 2:
            raw_questions = [(num, body, 'General') for num, body in inline_segments]

    questions = []
    seen_keys = set()
    
    # Extract captions from the full text
    captions = extract_captions(text)
    
    # Track which question numbers are present to detect missing diagram questions
    detected_numbers = set()

    for source_num, body, section_name in raw_questions:
        clean_body = body.strip()
        # Keep short questions too, especially for Tamil or concise objective papers.
        if len(clean_body) < 5:
            continue
        if is_instruction_text(clean_body):
            continue

        key = normalize_question_key(clean_body)
        if key in seen_keys:
            continue
        seen_keys.add(key)

        q_id = len(questions) + 1
        marks = extract_marks(clean_body)
        sub_parts = parse_sub_parts(clean_body, q_id)
        detected_numbers.add(q_id)
        
        # Include caption if available
        caption = captions.get(str(source_num), '')
        if caption:
            clean_body = f"{clean_body}\n[Caption: {caption}]"

        questions.append({
            "id": q_id,
            "number": str(q_id),
            "source_number": str(source_num),
            "section": section_name,
            "text": clean_body[:1500],
            "caption": caption,
            "sub_parts": sub_parts,
            "has_figure": has_figure_reference(clean_body),
            "is_draw_question": is_draw_question(clean_body),
            "marks": marks,
        })

    # Detect missing questions (gaps in numbering) - likely diagram questions
    if questions and len(questions) >= 2:
        max_q_num = max(detected_numbers)
        for missing_q in range(1, max_q_num + 1):
            if missing_q not in detected_numbers:
                # Found a gap - likely a diagram question that OCR missed
                questions.insert(missing_q - 1, {
                    "id": missing_q,
                    "number": str(missing_q),
                    "source_number": str(missing_q),
                    "section": "General",
                    "text": "[Diagram Question] This question contains a diagram or image that was not fully extracted by OCR. Please refer to your question paper.",
                    "caption": "",
                    "sub_parts": [],
                    "has_figure": True,
                    "is_draw_question": False,
                    "marks": None,
                })

    return questions


# ─────────────────────────────────────────────
# OCR HELPERS
# ─────────────────────────────────────────────

async def extract_text_from_pdf(pdf_bytes: bytes) -> str:
    import pdfplumber
    import io
    text = ""
    try:
        with pdfplumber.open(io.BytesIO(pdf_bytes)) as pdf:
            for page in pdf.pages:
                page_text = page.extract_text()
                if page_text:
                    text += page_text + "\n"
    except Exception as e:
        print(f"pdfplumber error: {e}")

    if not text.strip():
        text = await ocr_pdf_bytes(pdf_bytes)
    return text


async def extract_text_from_image(img_bytes: bytes) -> str:
    import pytesseract
    from PIL import Image
    import io

    pytesseract.pytesseract.tesseract_cmd = os.getenv(
        "TESSERACT_PATH",
        r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    )
    img = Image.open(io.BytesIO(img_bytes)).convert('L')
    img = img.point(lambda p: 255 if p > 170 else 0)
    return pytesseract.image_to_string(img, lang='eng+tam', config='--oem 3 --psm 6')


async def ocr_pdf_bytes(pdf_bytes: bytes) -> str:
    try:
        import pytesseract
        from PIL import Image
        from pdf2image import convert_from_bytes

        pytesseract.pytesseract.tesseract_cmd = os.getenv(
            "TESSERACT_PATH",
            r"C:\Program Files\Tesseract-OCR\tesseract.exe"
        )
        images = convert_from_bytes(pdf_bytes, dpi=200)
        text = ""
        for img in images:
            gray = img.convert('L').point(lambda p: 255 if p > 170 else 0)
            text += pytesseract.image_to_string(gray, lang='eng+tam', config='--oem 3 --psm 6') + "\n"
        return text
    except Exception as e:
        return f"OCR failed: {str(e)}"


# ─────────────────────────────────────────────
# DEBUG ENDPOINT — see raw extracted text
# ─────────────────────────────────────────────

@router.post("/debug-pdf")
async def debug_pdf(file: UploadFile = File(...)):
    contents = await file.read()
    text = await extract_text_from_pdf(contents)
    preamble, questions_text = strip_preamble(text)
    return {
        "preamble_preview": preamble[:500],
        "questions_text_preview": questions_text[:1000],
        "full_length": len(text),
    }


# ─────────────────────────────────────────────
# MAIN ENDPOINTS
# ─────────────────────────────────────────────

@router.post("/parse-qp")
async def parse_qp_text(body: TextInput):
    if not body.text.strip():
        raise HTTPException(status_code=400, detail="No text provided")

    normalized = normalize_raw_text(body.text)
    preamble, _ = strip_preamble(normalized)
    questions = parse_questions(normalized)
    duration = extract_duration(normalized)
    instructions = extract_instruction_lines(preamble)
    sections = build_sections_summary(questions)

    if not questions:
        raise HTTPException(
            status_code=422,
            detail="Could not parse any questions. Try the debug endpoint or paste text directly."
        )

    return {
        "questions": questions,
        "duration": duration,
        "duration_found": duration > 0,
        "instructions": instructions,
        "sections": sections,
        "total": len(questions),
        "source": "text",
    }


@router.post("/parse-qp-file")
async def parse_qp_file(
    file: UploadFile = File(...),
    mode: str = Form(default="pdf")
):
    contents = await file.read()

    if mode == "pdf":
        text = await extract_text_from_pdf(contents)
    else:
        text = await extract_text_from_image(contents)

    if not text.strip():
        raise HTTPException(status_code=422, detail="Could not extract text from file")

    normalized = normalize_raw_text(text)
    preamble, _ = strip_preamble(normalized)
    questions = parse_questions(normalized)
    duration = extract_duration(normalized)
    instructions = extract_instruction_lines(preamble)
    sections = build_sections_summary(questions)

    if not questions:
        raise HTTPException(
            status_code=422,
            detail="Could not parse questions from file"
        )

    return {
        "questions": questions,
        "duration": duration,
        "duration_found": duration > 0,
        "instructions": instructions,
        "sections": sections,
        "total": len(questions),
        "source": mode,
    }