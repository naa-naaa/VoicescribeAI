from fastapi import APIRouter, HTTPException
from pydantic import BaseModel
from typing import Optional
import re

router = APIRouter()


class FigureRequest(BaseModel):
    question_text: str
    caption: Optional[str] = None
    image_url: Optional[str] = None


VENN_LABEL_HINTS = [
    "hockey", "cricket", "football", "math", "arts", "music", "science",
    "english", "tamil", "biology", "chemistry", "physics", "club"
]

BIOLOGY_PART_HINTS = [
    "lamina", "midrib", "vein", "xylem", "phloem", "vascular bundle",
    "chloroplast", "upper epidermis", "lower epidermis", "guard cell",
    "stomata", "mesophyll", "cuticle", "air spaces"
]


def _clean_spaces(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "")).strip()


def _caption_prefix(caption: Optional[str]) -> str:
    c = _clean_spaces(caption or "")
    if not c:
        return ""
    return f" Caption says: {c}."


def _extract_numbers(raw_text: str) -> list[int]:
    nums = []
    for m in re.finditer(r"\b(\d{1,3})\b", raw_text or ""):
        n = int(m.group(1))
        if n not in nums:
            nums.append(n)
    return nums


def _extract_venn_labels(raw_text: str) -> list[str]:
    labels = []
    low = (raw_text or "").lower()

    for m in re.finditer(r"\b([A-Za-z]{3,}\s+Club)\b", raw_text or ""):
        label = _clean_spaces(m.group(1))
        if label and label not in labels:
            labels.append(label)

    for hint in VENN_LABEL_HINTS:
        if hint in low and hint != "club":
            label = hint.capitalize()
            if label not in labels:
                labels.append(label)

    return labels[:4]


def _extract_single_set_counts(raw_text: str, labels: list[str]) -> dict[str, int]:
    counts: dict[str, int] = {}
    if not raw_text:
        return counts

    for label in labels:
        p = re.compile(rf"\b{re.escape(label)}\b\s*[:\-]?\s*(\d{{1,3}})", re.IGNORECASE)
        m = p.search(raw_text)
        if m:
            counts[label] = int(m.group(1))

    return counts


def _resolve_label(labels: list[str], token: str) -> Optional[str]:
    t = _clean_spaces(token).lower()
    if not t:
        return None
    for label in labels:
        ll = label.lower()
        if t == ll or t in ll or ll in t:
            return label
    return None


def _describe_venn(raw_text: str, caption: Optional[str]) -> str:
    labels = _extract_venn_labels(raw_text)
    numbers = _extract_numbers(raw_text)
    single_counts = _extract_single_set_counts(raw_text, labels)
    low = (raw_text or "").lower()

    if len(labels) >= 3:
        label_text = f"{labels[0]}, {labels[1]}, and {labels[2]}"
    elif len(labels) == 2:
        label_text = f"{labels[0]} and {labels[1]}"
    elif len(labels) == 1:
        label_text = labels[0]
    else:
        label_text = "different groups"

    parts = [
        f"This Venn diagram compares students across {label_text}.{_caption_prefix(caption)}"
    ]

    if single_counts:
        preview = ", ".join([f"{k}: {v}" for k, v in list(single_counts.items())[:4]])
        parts.append(f"From the extracted text, direct set values near labels are: {preview}.")

    if numbers:
        num_preview = ", ".join(str(n) for n in numbers[:10])
        parts.append(f"Numbers detected in the diagram region include: {num_preview}.")

    m_only = re.search(r"only\s+([a-z ]+?)\s+and\s+only\s+([a-z ]+?)\b", low)
    if m_only:
        a_raw = m_only.group(1)
        b_raw = m_only.group(2)
        a = _resolve_label(labels, a_raw) or a_raw.strip().capitalize()
        b = _resolve_label(labels, b_raw) or b_raw.strip().capitalize()
        a_val = single_counts.get(a)
        b_val = single_counts.get(b)
        if a_val is not None and b_val is not None:
            parts.append(
                f"For this question, only {a} is {a_val} and only {b} is {b_val}, so together they are {a_val + b_val}."
            )
        else:
            parts.append(
                f"For this question, take the non-overlapping region of {a} and the non-overlapping region of {b}, then add them."
            )

    parts.append(
        "Read single-set answers from non-overlapping parts, pair intersections from two-circle overlaps, and all-three from the center overlap."
    )
    return " ".join(parts)


def _describe_biology(raw_text: str, caption: Optional[str]) -> str:
    low = (raw_text or "").lower()
    found = [p for p in BIOLOGY_PART_HINTS if p in low]

    if "leaf" in low or "cross-section" in low:
        lead = f"This is a biology diagram of a leaf cross-section.{_caption_prefix(caption)}"
    elif "cell" in low:
        lead = f"This is a biology cell-structure diagram.{_caption_prefix(caption)}"
    else:
        lead = f"This is a biology structure diagram.{_caption_prefix(caption)}"

    if found:
        parts_preview = ", ".join(found[:8])
        return (
            f"{lead} I can identify labeled parts such as {parts_preview}. "
            "Use the labels to answer function questions: xylem and phloem are transport tissues, epidermis is protective, and guard cells control stomata."
        )

    return (
        f"{lead} Focus on the labeled tissues and layers, then map each label to its function. "
        "If the question asks what the vascular bundle contains, answer xylem and phloem."
    )


def describe_figure_from_text(question_text: str, caption: Optional[str] = None) -> str:
    """
    Generate a description of a figure based on question text clues and caption.
    Uses pattern matching to identify common diagram types and provide descriptions.
    """
    raw_text = _clean_spaces(question_text)
    text = raw_text.lower()

    # Venn diagram detection with extracted labels and values.
    if 'venn' in text:
        return _describe_venn(raw_text, caption)
    
    # Circuit diagram detection
    if 'circuit' in text or 'circuit diagram' in text:
        return (
            f"This is an electrical circuit diagram.{_caption_prefix(caption)} It shows connections between components like resistors, capacitors, "
            "batteries, and switches. Trace the current path to understand the circuit behavior and answer the question."
        )
    
    # Graph/chart detection
    if 'graph' in text or 'chart' in text or 'plot' in text:
        return (
            f"This diagram shows a graph or chart.{_caption_prefix(caption)} Look at the axes to understand what is being measured. "
            "The horizontal axis (x-axis) and vertical axis (y-axis) are labeled. "
            "Find data points or lines and use them to answer the question about trends or specific values."
        )
    
    # Biology diagram detection with specific labeled-parts narration.
    if (
        'leaf' in text or 'plant' in text or 'cellular' in text or 'cross-section' in text
        or 'xylem' in text or 'phloem' in text or 'epidermis' in text or 'chloroplast' in text
    ):
        return _describe_biology(raw_text, caption)
    
    # Molecular structure detection
    if 'molecule' in text or 'atom' in text or 'bond' in text or ('structure' in text and 'leaf' not in text):
        return (
            f"This diagram shows molecular or atomic structure.{_caption_prefix(caption)} Atoms are represented as letters or symbols, "
            "and bonds between them are shown as lines. Count atoms, identify element types, and understand "
            "how they connect to answer the question."
        )
    
    # Map or geographical diagram
    if 'map' in text or 'geographic' in text or 'location' in text:
        return (
            f"This is a map or geographical diagram.{_caption_prefix(caption)} Use the compass directions, scale, and landmarks to "
            "identify locations and answer questions about geography or spatial relationships."
        )
    
    # Flow chart or process diagram
    if 'flow' in text or 'process' in text or 'cycle' in text or 'diagram' in text:
        return (
            f"This diagram shows a process, cycle, or flow.{_caption_prefix(caption)} Follow the arrows or connections from start to end "
            "to understand the sequence or relationships. Refer to labeled steps or stages to answer the question."
        )
    
    # Generic diagram fallback
    default_desc = (
        f"This question includes a diagram.{_caption_prefix(caption)} Examine all labeled parts, axes, legends, and captions. "
        "Use the visual information along with the question text to determine the answer. "
        "If multiple elements are shown, identify which one the question is asking about."
    )
    return default_desc


@router.post("/describe-figure")
async def describe_figure(body: FigureRequest):
    """
    Generate or fetch a description of a figure for accessibility.
    Used when a student requests a diagram description.
    """
    if not body.question_text:
        raise HTTPException(status_code=400, detail="No question text provided")
    
    try:
        description = describe_figure_from_text(body.question_text, body.caption)
        return {
            "description": description,
            "caption": body.caption or "",
            "from_cache": False,
            "generated": True,
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Failed to generate figure description: {str(e)}")


@router.get("/figure-test")
def figure_test():
    return {"status": "figure_analysis ready"}