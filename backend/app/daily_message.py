"""Thông điệp mỗi ngày: one short message a day, a small gift from Mirabi, for users from grade 10 up.

Nothing here uses AI or generates text. The whole library is the 500 messages in app/data/daily_messages.json, written
and reviewed beforehand (100 per category). `load_library` checks the file every time it is read (startup included),
so a library that is short, too long, duplicated or carries a banned phrase stops the server, never reaches a user.

Who gets it: accounts whose grade (users.school_grade, "Độ tuổi & lớp học") is grade 10, 11 or 12, university or adult.
Everyone else, an account without a grade included, gets 403 `daily_message_unavailable` and the app hides the entry
(mobile/src/dailyMessage/access.ts keeps the same rule).

Which day: the server calendar of the daily loop (days.py, DAILY_RESET_TIMEZONE, Asia/Ho_Chi_Minh by default), so the
day turns at 00:00 in Vietnam, not 07:00, whatever the device says. A day exists only once the user reads it: days the
app wasn't opened leave no row.

Choosing (`choose`, a pure function): on the first read of a day the message is picked and stored, and every later
read, on any device, returns that row. The pick is seeded by user and day, so concurrent first reads pick the same
message, and the unique key (user_id, local_date) keeps one row whatever happens.

1. Audience: messages for everyone (GENERAL_15_PLUS) plus those for the user's group (GRADE_10_12, STUDENT, WORKING).
   A message for another group is never a fallback: running short repeats a suitable message instead.
2. Repeats: a message never shown to this user comes first; once all have been shown, one not shown in the last
   RECENT_DAYS (90) days; only when the pool is smaller than that, the least recently shown.
3. Category: no category on more than MAX_SAME_CATEGORY_RUN (2) consecutive days. Categories shown less over the last
   BALANCE_WINDOW_DAYS weigh more, and yesterday's weighs less, so the mix stays even without a fixed rotation.
   Rule 2's 90 days outrank rule 3, and both give way only when nothing else is left.
4. Weighted pick: a category by those weights, then a message in it by its `weight`.

It is a gift, not a duty: there is no streak, no EXP, nothing lost for a day not opened.
"""
import json
import random
import re
import unicodedata
from collections import Counter
from dataclasses import dataclass
from datetime import date, timedelta
from functools import lru_cache
from pathlib import Path

import logging

from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from . import clock, days
from .db import get_db
from .errors import APIError
from .models import DailyMessageDefinition, User, UserDailyMessage, as_utc, utcnow
from .security import current_user

router = APIRouter(prefix="/api/daily-message", tags=["daily-message"])
log = logging.getLogger("refmi.daily_message")

DATA = Path(__file__).parent / "data" / "daily_messages.json"
LOCALE = "vi-VN"
CATEGORIES = ("RECOVERY", "ENERGY", "LET_GO", "REFLECTION", "CONNECTION")
PER_CATEGORY = 100
TOTAL = PER_CATEGORY * len(CATEGORIES)
CATEGORY_LABELS = {"RECOVERY": "Phục hồi", "ENERGY": "Năng lượng", "LET_GO": "Buông bỏ",
                   "REFLECTION": "Nhìn vào trong", "CONNECTION": "Kết nối"}
CATEGORY_ICONS = {"RECOVERY": "🌱", "ENERGY": "🔥", "LET_GO": "☁️", "REFLECTION": "🌙", "CONNECTION": "❤️"}
GENERAL = "GENERAL_15_PLUS"
AUDIENCES = (GENERAL, "GRADE_10_12", "STUDENT", "WORKING")
# The grade on the profile -> the group whose messages are added to the general ones. A grade not here: no access.
GRADE_AUDIENCE = {"grade10": "GRADE_10_12", "grade11": "GRADE_10_12", "grade12": "GRADE_10_12",
                  "university": "STUDENT", "adult": "WORKING"}

WORDS_MIN, WORDS_MAX = 12, 45  # space-separated words (Vietnamese syllables); most are 15–40
CHARS_MAX = 260
WEIGHT_MAX = 5
NEAR_DUPLICATE = 0.5  # Jaccard similarity of word pairs at which two messages count as one message reworded

RECENT_DAYS = 90
MAX_SAME_CATEGORY_RUN = 2
BALANCE_WINDOW_DAYS = 30
YESTERDAY_FACTOR = 0.5

# Phrases the library must never contain (content rules: no fortune telling, spirituality, diagnosis, pressure,
# substances, gambling, risky money advice, bodies, self-harm). Matched on whole words, ignoring case.
BANNED_PHRASES = (
    "vũ trụ", "định mệnh", "số phận", "phép màu", "tín hiệu", "bói", "tử vi", "chiêm tinh", "cung hoàng đạo",
    "may mắn sẽ", "sẽ gặp may", "bạn sẽ gặp", "bạn sắp gặp", "chắc chắn sẽ", "điều tốt đẹp đang đến", "tiền bạc đang",
    "trầm cảm", "rối loạn", "bạn đang kiệt sức", "bạn đang buồn", "bạn đang mệt", "bạn đang lo âu", "bạn đang căng thẳng",
    "bạn phải", "không được bỏ cuộc", "thành công chỉ dành", "đừng lười",
    "tự tử", "tự hại", "tự làm đau", "rượu", "bia", "thuốc lá", "ma túy", "chất kích thích", "cờ bạc", "cá cược",
    "đầu tư tiền", "chứng khoán", "tiền ảo", "vay tiền", "giảm cân", "béo", "gầy", "ngoại hình",
    "chúa", "phật", "cầu nguyện", "nghiệp chướng", "kiếp trước",
    "chẩn đoán", "uống thuốc", "bác sĩ", "luật sư",
    "mirabi", "streak", "exp", "chuỗi ngày",
    # The content standard: slogans and clichés, toxic positivity, fear, childish hype, quotes and placeholders.
    "tin vào chính mình", "tuyệt vời hơn bạn nghĩ", "luôn tích cực", "đừng bao giờ từ bỏ", "rồi sẽ ổn", "sống hết mình",
    "một ngày tuyệt vời", "làm được mọi thứ", "theo đuổi ước mơ", "thành công đang chờ", "chỉ cần cố gắng",
    "cố gắng mỗi ngày", "hãy yêu bản thân", "hãy vui lên", "đều có lý do", "suy nghĩ tích cực", "đừng buồn",
    "ngày mai chắc chắn", "cố lên", "chiến binh", "siêu cấp", "giỏi lắm", "vô thường",
    "sẽ hối tiếc", "đừng lãng phí", "không ai có thể giúp", "chưa đủ cố gắng", "cuộc sống không chờ", "bỏ phí",
    "vô dụng", "kém cỏi", "thua cuộc", "phải thành công", "không được phép",
    "khuyết danh", "trích dẫn", "placeholder", "lorem", "message",
    # Mirabi doesn't know how the reader feels: nothing that assumes it.
    "có vẻ hôm nay bạn", "bạn đang chịu", "bạn đã trải qua", "bạn đang cảm thấy", "dạo này bạn", "bạn đang gặp",
)
# Words that are fine only in a healthy, forward-looking frame: each message holding one lists it in `reviewedTerms`,
# which an editor fills after reading it in context, so a new one can't slip in unread.
REVIEW_TERMS = ("thất bại", "sai lầm", "tụt lại", "lãng phí", "hối tiếc", "bắt buộc", "áp lực", "mệt", "buồn",
                "lo lắng", "cô đơn")
FORMS = ("INSIGHT", "ACTION", "REFLECTION", "RECOGNITION", "PERSPECTIVE")
QUALITY = ("meaningfulness", "specificity", "positivity", "practicality", "originality", "audienceFit")
QUALITY_EACH_MIN, QUALITY_TOTAL_MIN = 4, 25
# Lecturing: a few "Hãy…"/"Đừng…" openings per category at most, "bạn nên" rarely; "bạn phải" is banned above.
LECTURE_OPENINGS_MAX = 5
SHOULD_MAX = 2
TOPICS_MIN, TOPIC_MAX = 8, 15


class LibraryError(ValueError):
    pass


def _words(text: str) -> list[str]:
    return re.findall(r"\w+", unicodedata.normalize("NFC", text).lower())


def _pairs(text: str) -> set[tuple[str, str]]:
    w = _words(text)
    return set(zip(w, w[1:]))


def similarity(a: str, b: str) -> float:
    x, y = _pairs(a), _pairs(b)
    return len(x & y) / len(x | y) if x and y else 0.0


def banned_in(text: str) -> list[str]:
    return _has(text, BANNED_PHRASES)


def validate_library(entries) -> list[str]:
    """Every problem of the library, empty when it is fit to serve."""
    if not isinstance(entries, list):
        return ["the library must be a list of messages"]
    problems: list[str] = []
    if len(entries) != TOTAL:
        problems.append(f"{len(entries)} messages, expected exactly {TOTAL}")
    counts = Counter(e.get("category") for e in entries if isinstance(e, dict))
    for category in CATEGORIES:
        if counts.get(category, 0) != PER_CATEGORY:
            problems.append(f"{category}: {counts.get(category, 0)} messages, expected {PER_CATEGORY}")
    codes: Counter = Counter()
    texts: dict[str, str] = {}
    for i, e in enumerate(entries):
        if not isinstance(e, dict):
            problems.append(f"#{i}: not an object")
            continue
        code = e.get("code")
        where = code if isinstance(code, str) else f"#{i}"
        codes[code] += 1
        category = e.get("category")
        if category not in CATEGORIES:
            problems.append(f"{where}: unknown category {category!r}")
        elif not (isinstance(code, str) and re.fullmatch(rf"{category}_(\d{{3}})", code)
                  and 1 <= int(code[-3:]) <= PER_CATEGORY):
            problems.append(f"{where}: code must be {category}_001 … {category}_{PER_CATEGORY:03d}")
        content = e.get("content")
        if not isinstance(content, str) or not content.strip():
            problems.append(f"{where}: empty content")
            continue
        if content != content.strip() or "\n" in content or "  " in content:
            problems.append(f"{where}: stray spaces or line breaks")
        n = len(content.split())
        if not WORDS_MIN <= n <= WORDS_MAX:
            problems.append(f"{where}: {n} words, allowed {WORDS_MIN}–{WORDS_MAX}")
        if len(content) > CHARS_MAX:
            problems.append(f"{where}: {len(content)} characters, at most {CHARS_MAX}")
        for phrase in banned_in(content):
            problems.append(f"{where}: banned phrase {phrase!r}")
        key = " ".join(_words(content))
        if key in texts:
            problems.append(f"{where}: same content as {texts[key]}")
        texts.setdefault(key, where)
        audience = e.get("audience")
        if not (isinstance(audience, list) and audience and all(a in AUDIENCES for a in audience)
                and len(set(audience)) == len(audience)):
            problems.append(f"{where}: audience must be a non-empty list of {', '.join(AUDIENCES)}")
        elif GENERAL in audience and len(audience) > 1:
            problems.append(f"{where}: {GENERAL} already includes every group")
        if e.get("locale") != LOCALE:
            problems.append(f"{where}: locale must be {LOCALE}")
        if not isinstance(e.get("active"), bool):
            problems.append(f"{where}: active must be true or false")
        weight = e.get("weight")
        if not (isinstance(weight, int) and not isinstance(weight, bool) and 1 <= weight <= WEIGHT_MAX):
            problems.append(f"{where}: weight must be a whole number 1–{WEIGHT_MAX}")
        if any(mark in content for mark in ('"', "“", "”", "—", "…", "...")):
            problems.append(f"{where}: quotation marks, dashes or ellipses (messages are original, not quotes)")
        if not (isinstance(e.get("topic"), str) and re.fullmatch(r"[A-Z][A-Z_]{1,31}", e["topic"])):
            problems.append(f"{where}: topic must be an UPPER_SNAKE code")
        if e.get("form") not in FORMS:
            problems.append(f"{where}: form must be one of {', '.join(FORMS)}")
        idea = e.get("coreIdea")
        if not (isinstance(idea, str) and idea.strip() and len(idea.split()) <= 15):
            problems.append(f"{where}: coreIdea must say the message's one idea in at most 15 words")
        quality = e.get("quality")
        if not (isinstance(quality, dict) and set(quality) == set(QUALITY)
                and all(isinstance(quality[k], int) and not isinstance(quality[k], bool) and 1 <= quality[k] <= 5 for k in QUALITY)):
            problems.append(f"{where}: quality must score {', '.join(QUALITY)} from 1 to 5")
        elif min(quality.values()) < QUALITY_EACH_MIN or sum(quality.values()) < QUALITY_TOTAL_MIN:
            problems.append(f"{where}: below the quality bar (each ≥ {QUALITY_EACH_MIN}, total ≥ {QUALITY_TOTAL_MIN}): rewrite it")
        found = review_terms_in(content)
        if not isinstance(e.get("reviewedTerms"), list) or sorted(e["reviewedTerms"]) != found:
            problems.append(f"{where}: reviewedTerms must list exactly the words to review it holds: {found}")
    problems += [f"{code}: code used {n} times" for code, n in codes.items() if n > 1]
    problems += [f"{a} and {b}: near-duplicate ({s:.2f})" for a, b, s in near_duplicates(entries)]
    problems += [f"{a} and {b}: same core idea" for a, b in same_ideas(entries)]
    problems += audience_misfits(entries)
    for category in CATEGORIES:
        mine = [e for e in entries if isinstance(e, dict) and e.get("category") == category and isinstance(e.get("content"), str)]
        if not mine:
            continue
        lecturing = [e["code"] for e in mine if _words(e["content"])[:1] in (["hãy"], ["đừng"])]
        if len(lecturing) > LECTURE_OPENINGS_MAX:
            problems.append(f"{category}: {len(lecturing)} messages open with Hãy/Đừng, at most {LECTURE_OPENINGS_MAX}")
        should = [e["code"] for e in mine if " bạn nên " in " " + " ".join(_words(e["content"])) + " "]
        if len(should) > SHOULD_MAX:
            problems.append(f"{category}: {len(should)} messages say 'bạn nên', at most {SHOULD_MAX}")
        topics = Counter(e.get("topic") for e in mine)
        if len(topics) < TOPICS_MIN:
            problems.append(f"{category}: {len(topics)} topics, at least {TOPICS_MIN}")
        problems += [f"{category}: topic {t} on {n} messages, at most {TOPIC_MAX}" for t, n in topics.items() if n > TOPIC_MAX]
    return problems


# Words that tie a message to one group: a message for everyone must hold none, a work message no school word, and a
# school or university message no work word.
WORK_WORDS = ("đồng nghiệp", "công ty", "quản lý", "cấp trên", "sếp", "chỗ làm", "tan ca", "thăng chức", "đi làm",
              "ngày làm việc", "phòng ban", "văn phòng")
SCHOOL_WORDS = ("thầy cô", "giảng viên", "giảng đường", "lớp học thêm", "bài kiểm tra", "kỳ thi", "phòng thi", "mùa thi",
                "ký túc xá", "khối thi", "học kỳ", "thực tập", "tổ hợp môn", "cùng lớp", "xét tuyển", "ra chơi", "đại học")


def _has(text: str, words) -> list[str]:
    """The phrases found inside one clause (never across a comma or a full stop)."""
    clauses = [" " + " ".join(_words(c)) + " " for c in re.split(r"[.,;:!?()]", text)]
    return [w for w in words if any(f" {w} " in c for c in clauses)]


def audience_misfits(entries) -> list[str]:
    found = []
    for e in entries:
        if not (isinstance(e, dict) and isinstance(e.get("content"), str) and isinstance(e.get("audience"), list)):
            continue
        audience, text = set(e["audience"]), e["content"]
        if audience == {GENERAL} and (hits := _has(text, WORK_WORDS + SCHOOL_WORDS)):
            found.append(f"{e.get('code')}: for everyone but says {hits}")
        elif audience == {"WORKING"} and (hits := _has(text, SCHOOL_WORDS)):
            found.append(f"{e.get('code')}: a work message that says {hits}")
        elif audience and audience <= {"GRADE_10_12", "STUDENT"} and (hits := _has(text, WORK_WORDS)):
            found.append(f"{e.get('code')}: a school message that says {hits}")
    return found


def review_terms_in(text: str) -> list[str]:
    return sorted(_has(text, REVIEW_TERMS))


def same_ideas(entries) -> list[tuple[str, str]]:
    """Messages whose core ideas are the same sentence, or the same words in another order."""
    seen: dict[str, str] = {}
    found = []
    for e in entries:
        if isinstance(e, dict) and isinstance(e.get("coreIdea"), str):
            key = " ".join(sorted(_words(e["coreIdea"])))
            if key in seen:
                found.append((seen[key], e.get("code")))
            seen.setdefault(key, e.get("code"))
    return found


def near_duplicates(entries) -> list[tuple[str, str, float]]:
    items = [(e.get("code"), _pairs(e["content"])) for e in entries if isinstance(e, dict) and isinstance(e.get("content"), str)]
    found = []
    for i, (a, x) in enumerate(items):
        for b, y in items[i + 1:]:
            if x and y:
                s = len(x & y) / len(x | y)
                if s >= NEAR_DUPLICATE:
                    found.append((a, b, s))
    return found


@lru_cache(maxsize=1)
def _read(path: str, mtime: float) -> tuple:
    entries = json.loads(Path(path).read_text(encoding="utf-8"))
    problems = validate_library(entries)
    if problems:
        raise LibraryError(f"{path}: {len(problems)} problem(s): " + "; ".join(problems[:20]))
    return tuple(entries)


def load_library(path: Path = DATA) -> list[dict]:
    """The checked library (raises LibraryError on any problem)."""
    return [dict(e) for e in _read(str(path), path.stat().st_mtime)]


def seed_messages(db: Session) -> None:
    """Writes the library by code: new codes are added, changed ones updated in place, codes no longer in the file
    made inactive. Never deletes a definition, so users' past days keep their message. Safe at every start."""
    existing = {row.code: row for row in db.scalars(select(DailyMessageDefinition))}
    now = utcnow()
    for e in load_library():
        values = {"category": e["category"], "topic": e["topic"], "core_idea": e["coreIdea"], "content": e["content"],
                  "audience_json": json.dumps(e["audience"]), "locale": e["locale"], "active": e["active"],
                  "weight": e["weight"]}
        row = existing.pop(e["code"], None)
        if row is None:
            db.add(DailyMessageDefinition(code=e["code"], created_at=now, updated_at=now, **values))
        elif any(getattr(row, k) != v for k, v in values.items()):
            for k, v in values.items():
                setattr(row, k, v)
            row.updated_at = now
    for row in existing.values():
        if row.active:
            row.active, row.updated_at = False, now
    db.flush()
    counts = library_counts(db)
    if counts != {c: PER_CATEGORY for c in CATEGORIES}:
        log.error("daily message library in the database is incomplete: %s (expected %d per category)", counts, PER_CATEGORY)
    else:
        log.info("daily message library: %d active %s messages, %s", sum(counts.values()), LOCALE, counts)


def library_counts(db: Session) -> dict[str, int]:
    """Active messages per category in the database (what the selection can draw from)."""
    rows = db.execute(select(DailyMessageDefinition.category, func.count())
                      .where(DailyMessageDefinition.active.is_(True), DailyMessageDefinition.locale == LOCALE)
                      .group_by(DailyMessageDefinition.category))
    found = dict(rows.all())
    return {c: found.get(c, 0) for c in CATEGORIES}


# ------------------------------------------------------------------------------------------ choosing a message
@dataclass(frozen=True)
class Candidate:
    id: int
    category: str
    audience: frozenset
    weight: int = 1


@dataclass(frozen=True)
class Shown:
    day: date
    message_id: int
    category: str


def audience_of(user: User) -> str | None:
    return GRADE_AUDIENCE.get(user.school_grade or "")


def eligible(user: User) -> bool:
    return audience_of(user) is not None


def blocked_category(history: list[Shown], day: date) -> str | None:
    """The category of the last MAX_SAME_CATEGORY_RUN days if they were all one category (consecutive days only)."""
    by_day = {h.day: h.category for h in history}
    run = [by_day.get(day - timedelta(days=n)) for n in range(1, MAX_SAME_CATEGORY_RUN + 1)]
    return run[0] if run[0] is not None and all(c == run[0] for c in run) else None


def category_weights(history: list[Shown], day: date) -> dict[str, float]:
    since = day - timedelta(days=BALANCE_WINDOW_DAYS)
    recent = Counter(h.category for h in history if since <= h.day < day)
    yesterday = next((h.category for h in history if h.day == day - timedelta(days=1)), None)
    return {c: (1.0 / (1 + recent[c])) * (YESTERDAY_FACTOR if c == yesterday else 1.0) for c in CATEGORIES}


def choose(library: list[Candidate], history: list[Shown], audience: str, day: date, seed: str) -> Candidate | None:
    """The message for `day` (see the module's docstring); None only when the library has nothing for this audience."""
    pool = [m for m in library if GENERAL in m.audience or audience in m.audience]
    if not pool:
        return None
    last_shown: dict[int, date] = {}
    for h in history:
        if h.day < day and (h.message_id not in last_shown or h.day > last_shown[h.message_id]):
            last_shown[h.message_id] = h.day
    cutoff = day - timedelta(days=RECENT_DAYS)
    unseen = [m for m in pool if m.id not in last_shown]
    rested = [m for m in pool if m.id not in last_shown or last_shown[m.id] <= cutoff]
    oldest = min((last_shown[m.id] for m in pool if m.id in last_shown), default=None)
    stale = [m for m in pool if m.id not in last_shown or last_shown[m.id] == oldest]
    blocked = blocked_category(history, day)
    picked = None
    for tier, keep_run_rule in ((unseen, True), (rested, True), (rested, False), (stale, True), (stale, False), (pool, False)):
        candidates = [m for m in tier if not (keep_run_rule and m.category == blocked)]
        if candidates:
            picked = candidates
            break
    rng = random.Random(seed)
    weights = category_weights(history, day)
    categories = sorted({m.category for m in picked})
    category = rng.choices(categories, weights=[weights[c] for c in categories])[0]
    in_category = sorted((m for m in picked if m.category == category), key=lambda m: m.id)
    return rng.choices(in_category, weights=[m.weight for m in in_category])[0]


# ------------------------------------------------------------------------------------------ the user's day
def daily_user(user: User = Depends(current_user)) -> User:
    if not eligible(user):
        raise APIError(403, "daily_message_unavailable", "Thông điệp mỗi ngày dành cho người dùng từ lớp 10 trở lên")
    return user


def today() -> date:
    return days.today(clock.now())


def _row(db: Session, user_id: int, day: date) -> UserDailyMessage | None:
    return db.scalar(select(UserDailyMessage).where(UserDailyMessage.user_id == user_id, UserDailyMessage.local_date == day))


def today_row(db: Session, user: User) -> UserDailyMessage:
    """Today's message, chosen and stored on the first read; the same row on every read after it."""
    day = today()
    row = _row(db, user.id, day)
    if row is not None:
        return row
    library = [Candidate(d.id, d.category, frozenset(json.loads(d.audience_json)), d.weight)
               for d in db.scalars(select(DailyMessageDefinition).where(DailyMessageDefinition.active.is_(True),
                                                                        DailyMessageDefinition.locale == LOCALE))]
    history = [Shown(d, m, c) for d, m, c in db.execute(
        select(UserDailyMessage.local_date, UserDailyMessage.message_id, DailyMessageDefinition.category)
        .join(DailyMessageDefinition, DailyMessageDefinition.id == UserDailyMessage.message_id)
        .where(UserDailyMessage.user_id == user.id))]
    pick = choose(library, history, audience_of(user), day, seed=f"{user.id}:{day.isoformat()}")
    if pick is None:
        log.error("no daily message for user %s (audience %s): %d active %s messages in the database",
                  user.id, audience_of(user), len(library), LOCALE)
        raise APIError(503, "daily_message_library_empty", "Thư viện thông điệp chưa sẵn sàng")
    row = UserDailyMessage(user_id=user.id, message_id=pick.id, local_date=day, created_at=clock.now())
    try:
        with db.begin_nested():
            db.add(row)
    except IntegrityError:  # another request stored today's message first: that one is the day's
        row = _row(db, user.id, day)
    db.commit()
    return row


def view(db: Session, row: UserDailyMessage) -> dict:
    d = db.get(DailyMessageDefinition, row.message_id)
    return {"date": row.local_date.isoformat(), "opened": row.opened_at is not None,
            "opened_at": as_utc(row.opened_at).isoformat() if row.opened_at else None,
            "message": {"id": d.id, "code": d.code, "category": d.category, "category_label": CATEGORY_LABELS[d.category],
                        "category_icon": CATEGORY_ICONS[d.category], "content": d.content,
                        "saved": row.saved_at is not None,
                        "saved_at": as_utc(row.saved_at).isoformat() if row.saved_at else None}}


@router.get("/today")
def get_today(user: User = Depends(daily_user), db: Session = Depends(get_db)):
    return view(db, today_row(db, user))


@router.post("/today/open")
def open_today(user: User = Depends(daily_user), db: Session = Depends(get_db)):
    """Turns today's card over (once: a second call keeps the first time). Never picks another message."""
    row = today_row(db, user)
    if row.opened_at is None:
        row.opened_at = clock.now()
        db.commit()
    return view(db, row)


def _set_saved(db: Session, row: UserDailyMessage, saved: bool) -> dict:
    if saved and row.saved_at is None:
        now = clock.now()
        row.saved_at = now
        row.opened_at = row.opened_at or now  # only a message seen can be kept
        db.commit()
    elif not saved and row.saved_at is not None:
        row.saved_at = None
        db.commit()
    return view(db, row)


@router.post("/today/save")
def save_today(user: User = Depends(daily_user), db: Session = Depends(get_db)):
    """Keeps today's message in "Thông điệp của tôi". Idempotent: saving again changes nothing."""
    return _set_saved(db, today_row(db, user), True)


@router.delete("/today/save")
def unsave_today(user: User = Depends(daily_user), db: Session = Depends(get_db)):
    """Takes it out of "Thông điệp của tôi"; the day keeps its message."""
    return _set_saved(db, today_row(db, user), False)


def _past_row(db: Session, user: User, day: date) -> UserDailyMessage:
    row = _row(db, user.id, day)
    if row is None or row.opened_at is None:
        raise APIError(404, "daily_message_not_found", "No message for that day")
    return row


@router.post("/{day}/save")
def save_day(day: date, user: User = Depends(daily_user), db: Session = Depends(get_db)):
    """Saving from the history (a day already opened)."""
    return _set_saved(db, _past_row(db, user, day), True)


@router.delete("/{day}/save")
def unsave_day(day: date, user: User = Depends(daily_user), db: Session = Depends(get_db)):
    return _set_saved(db, _past_row(db, user, day), False)


@router.get("/history")
def history(page: int = Query(default=1, ge=1, le=10_000), page_size: int = Query(default=20, ge=1, le=50),
            category: str | None = Query(default=None), saved_only: bool = Query(default=False),
            user: User = Depends(daily_user), db: Session = Depends(get_db)):
    """The days whose card was opened, newest first (a card not turned over yet stays a surprise)."""
    if category is not None and category not in CATEGORIES:
        raise APIError(422, "invalid_category", f"category must be one of {', '.join(CATEGORIES)}")
    where = [UserDailyMessage.user_id == user.id, UserDailyMessage.opened_at.is_not(None)]
    if saved_only:
        where.append(UserDailyMessage.saved_at.is_not(None))
    query = select(UserDailyMessage).join(DailyMessageDefinition, DailyMessageDefinition.id == UserDailyMessage.message_id)
    if category is not None:
        where.append(DailyMessageDefinition.category == category)
    total = db.scalar(select(func.count()).select_from(query.where(*where).subquery())) or 0
    rows = list(db.scalars(query.where(*where).order_by(UserDailyMessage.local_date.desc())
                           .offset((page - 1) * page_size).limit(page_size)))
    return {"items": [view(db, r) for r in rows], "page": page, "page_size": page_size, "total": total,
            "has_more": page * page_size < total}


@router.get("/categories")
def categories(user: User = Depends(daily_user)):
    return [{"id": c, "label": CATEGORY_LABELS[c], "icon": CATEGORY_ICONS[c]} for c in CATEGORIES]
