"""Thông điệp mỗi ngày (app/daily_message.py): the 500-message library, one fixed message a day per user, the selection
rules, who may see it, and the API."""
import copy
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

import pytest
from sqlalchemy import func, select

from app import daily_message as dm
from app.config import settings
from app.db import SessionLocal
from app.main import startup
from app.models import DailyMessageDefinition, User, UserDailyMessage
from conftest import bearer, login, register

TODAY = "/api/daily-message/today"


def sign_in(client, email="aqua@example.com", age=25, grade="adult"):
    extra = {} if grade is None else {"age": age, "school_grade": grade}
    assert register(client, email=email, **extra).status_code == 201
    return bearer(login(client, email=email).json()["access_token"])


@pytest.fixture()
def auth(client):
    return sign_in(client)


def rows(user_email="aqua@example.com"):
    with SessionLocal() as s:
        user_id = s.scalar(select(User.id).where(User.email == user_email))
        return list(s.execute(select(UserDailyMessage.local_date, UserDailyMessage.message_id, DailyMessageDefinition.category,
                                     DailyMessageDefinition.audience_json)
                              .join(DailyMessageDefinition, DailyMessageDefinition.id == UserDailyMessage.message_id)
                              .where(UserDailyMessage.user_id == user_id).order_by(UserDailyMessage.local_date)))


def days_of_messages(client, headers, clock, n):
    """Reads today's message on n consecutive days; the list of answers."""
    answers = []
    for _ in range(n):
        answers.append(client.get(TODAY, headers=headers).json())
        clock.advance(days=1)
    return answers


# ---------------------------------------------------------------------------------------------------- the library
def test_the_library_has_exactly_500_checked_messages_100_per_category():
    entries = dm.load_library()
    assert len(entries) == 500
    assert {c: sum(e["category"] == c for e in entries) for c in dm.CATEGORIES} == {c: 100 for c in dm.CATEGORIES}
    assert dm.validate_library(entries) == []
    for category in dm.CATEGORIES:
        assert sorted(e["code"] for e in entries if e["category"] == category) == [f"{category}_{n:03d}" for n in range(1, 101)]
    # Most of the library is for everyone, so the groups don't split it into small pools.
    general = sum(e["audience"] == ["GENERAL_15_PLUS"] for e in entries)
    assert general >= 300
    for group in ("GRADE_10_12", "STUDENT", "WORKING"):
        assert sum(group in e["audience"] for e in entries) >= 20
    assert all(e["locale"] == "vi-VN" and e["active"] is True and e["weight"] >= 1 for e in entries)
    assert not dm.near_duplicates(entries)


@pytest.mark.parametrize("change, problem", [
    (lambda e: e.pop(), "499 messages"),
    (lambda e: e.append(dict(e[0], content="Một câu hoàn toàn khác để đủ số lượng, không trùng với bất kỳ thông điệp nào trong thư viện này.")), "501 messages"),
    (lambda e: e[0].update(content="   "), "empty content"),
    (lambda e: e[0].update(category="LUCK"), "unknown category"),
    (lambda e: e[0].update(audience=["KIDS"]), "audience must be"),
    (lambda e: e[0].update(audience=["GENERAL_15_PLUS", "WORKING"]), "already includes every group"),
    (lambda e: e[0].update(locale="en-US"), "locale must be"),
    (lambda e: e[0].update(active="yes"), "active must be"),
    (lambda e: e[0].update(weight=0), "weight must be"),
    (lambda e: e[1].update(content=e[0]["content"]), "same content"),
    (lambda e: e[1].update(content=e[0]["content"].replace(".", "!")), "same content"),
    (lambda e: e[1].update(code=e[0]["code"]), "code used 2 times"),
    (lambda e: e[0].update(content=" ".join(["ngày"] * 50)), "50 words"),
    (lambda e: e[0].update(content="Ngắn quá."), "2 words"),
    (lambda e: e[0].update(content="Hôm nay vũ trụ đang gửi tín hiệu cho bạn, hãy mở lòng đón nhận điều tốt đẹp sắp tới nhé."), "banned phrase 'vũ trụ'"),
    (lambda e: e[0].update(content="Bạn đang trầm cảm nên hãy nghỉ ngơi nhiều hơn và đi gặp bác sĩ sớm nhất có thể nhé bạn."), "banned phrase 'trầm cảm'"),
    # The content standard.
    (lambda e: e[0].update(content="Hãy tin vào chính mình vì bạn tuyệt vời hơn bạn nghĩ rất nhiều, và mọi chuyện rồi sẽ ổn thôi."), "banned phrase 'tin vào chính mình'"),
    (lambda e: e[0].update(content="Có vẻ hôm nay bạn đang mệt nên thử dành ra vài phút ngồi yên bên cửa sổ trước khi làm tiếp."), "banned phrase 'có vẻ hôm nay bạn'"),
    (lambda e: e[0].update(content="Nếu hôm nay bạn không cố gắng thì ngày mai bạn sẽ hối tiếc, vì cuộc sống không chờ đợi một ai cả."), "banned phrase 'sẽ hối tiếc'"),
    (lambda e: e[0].update(content="“Hành trình vạn dặm bắt đầu từ một bước chân nhỏ bé” là điều nhiều người vẫn nhắc nhau mỗi khi bắt đầu."), "quotation marks"),
    (lambda e: e[0].update(quality=dict(e[0]["quality"], originality=3)), "below the quality bar"),
    (lambda e: e[0].update(quality={k: 4 for k in dm.QUALITY} | {"meaningfulness": 0}), "quality must score"),
    (lambda e: e[0].pop("quality"), "quality must score"),
    (lambda e: e[0].update(coreIdea=""), "coreIdea must say"),
    (lambda e: e[0].update(topic="rest"), "topic must be"),
    (lambda e: e[0].update(form="SLOGAN"), "form must be"),
    (lambda e: e[1].update(coreIdea=e[0]["coreIdea"]), "same core idea"),
    (lambda e: e[0].update(content="Thử viết ra ba việc cần làm, rồi gạch bớt một việc không thật sự cần trong hôm nay để bớt áp lực.", reviewedTerms=[]), "reviewedTerms must list"),
    (lambda e: [m.update(topic="REST") for m in e if m["category"] == "RECOVERY"], "topic REST on 100 messages"),
    (lambda e: [m.update(content="Hãy " + m["content"][0].lower() + m["content"][1:]) for m in e[:6]], "open with Hãy/Đừng"),
])
def test_a_library_that_breaks_a_rule_is_refused(change, problem):
    entries = copy.deepcopy(dm.load_library())
    change(entries)
    assert any(problem in p for p in dm.validate_library(entries)), dm.validate_library(entries)[:5]


def test_a_reworded_copy_counts_as_a_near_duplicate():
    entries = copy.deepcopy(dm.load_library())
    words = entries[0]["content"].split()
    entries[1]["content"] = " ".join(words[:-1] + ["thôi."])
    assert any("near-duplicate" in p for p in dm.validate_library(entries))


def test_a_broken_library_file_stops_loading(tmp_path):
    entries = dm.load_library()[:-1]
    path = tmp_path / "daily_messages.json"
    path.write_text(json.dumps(entries, ensure_ascii=False), encoding="utf-8")
    with pytest.raises(dm.LibraryError, match="499 messages"):
        dm.load_library(path)


# ---------------------------------------------------------------------------------------------------- seeding
def test_seeding_is_idempotent_updates_by_code_and_keeps_history(client, auth, monkeypatch):
    with SessionLocal() as s:
        assert s.scalar(select(func.count()).select_from(DailyMessageDefinition)) == 500
    startup()  # a restart seeds again
    with SessionLocal() as s:
        assert s.scalar(select(func.count()).select_from(DailyMessageDefinition)) == 500
    today = client.get(TODAY, headers=auth).json()
    code = today["message"]["code"]
    changed = [dict(e, content="Một câu mới cho cùng mã, viết lại nhẹ nhàng hơn để bạn đọc thấy dễ chịu hơn trong ngày.") if e["code"] == code else e
               for e in dm.load_library() if e["code"] != "CONNECTION_100" or code == "CONNECTION_100"]
    monkeypatch.setattr(dm, "load_library", lambda: changed)
    with SessionLocal() as s:
        dm.seed_messages(s)
        s.commit()
        assert s.scalar(select(func.count()).select_from(DailyMessageDefinition)) == 500  # nothing deleted
        assert s.scalar(select(DailyMessageDefinition.content).where(DailyMessageDefinition.code == code)).startswith("Một câu mới")
        if code != "CONNECTION_100":
            assert s.scalar(select(DailyMessageDefinition.active).where(DailyMessageDefinition.code == "CONNECTION_100")) is False
        assert s.scalar(select(func.count()).select_from(UserDailyMessage)) == 1
    again = client.get(TODAY, headers=auth).json()
    assert again["message"]["code"] == code and again["message"]["content"].startswith("Một câu mới")


# ---------------------------------------------------------------------------------------------------- one a day
def test_the_first_read_of_a_day_picks_a_message_and_every_read_after_returns_it(client, auth):
    first = client.get(TODAY, headers=auth)
    assert first.status_code == 200
    body = first.json()
    assert body["opened"] is False and body["message"]["saved"] is False and body["message"]["content"]
    assert body["message"]["category"] in dm.CATEGORIES and body["date"] == dm.today().isoformat()
    for _ in range(3):  # reload
        assert client.get(TODAY, headers=auth).json() == body
    startup()  # the server restarts
    assert client.get(TODAY, headers=auth).json() == body
    client.post("/api/auth/logout", headers=auth, json={})
    other_device = bearer(login(client).json()["access_token"])  # signing in again, on another device
    assert client.get(TODAY, headers=other_device).json() == body
    assert len(rows()) == 1


def test_a_new_day_brings_a_new_message(client, auth, clock):
    a = client.get(TODAY, headers=auth).json()
    clock.advance(days=1)
    b = client.get(TODAY, headers=auth).json()
    assert b["date"] == (date.fromisoformat(a["date"]) + timedelta(days=1)).isoformat()
    assert b["message"]["id"] != a["message"]["id"] and b["opened"] is False
    clock.advance(days=1)
    assert client.get(TODAY, headers=auth).json()["message"]["id"] not in (a["message"]["id"], b["message"]["id"])


def test_a_day_the_app_was_not_opened_leaves_no_row(client, auth, clock):
    client.get(TODAY, headers=auth)
    clock.advance(days=3)
    client.get(TODAY, headers=auth)
    assert [r.local_date for r in rows()] == [dm.today() - timedelta(days=3), dm.today()]


def test_no_repeat_within_90_days_and_no_category_three_days_running(client, auth, clock):
    answers = days_of_messages(client, auth, clock, 120)
    ids = [a["message"]["id"] for a in answers]
    assert len(set(ids)) == 120  # the pool is large enough: nothing came back at all
    categories = [a["message"]["category"] for a in answers]
    assert all(not (categories[i] == categories[i + 1] == categories[i + 2]) for i in range(len(categories) - 2))
    # Balanced over time without a fixed rotation: every category shows up, none dominates.
    counts = {c: categories.count(c) for c in dm.CATEGORIES}
    assert min(counts.values()) >= 15 and max(counts.values()) <= 35, counts
    assert categories[:5] != categories[5:10]  # not a fixed cycle


@pytest.mark.parametrize("grade, age, group", [("grade10", 15, "GRADE_10_12"), ("grade12", 17, "GRADE_10_12"),
                                               ("university", 20, "STUDENT"), ("adult", 30, "WORKING")])
def test_each_group_only_gets_messages_meant_for_it(client, clock, grade, age, group):
    headers = sign_in(client, age=age, grade=grade)
    days_of_messages(client, headers, clock, 60)
    seen = [set(json.loads(r.audience_json)) for r in rows()]
    assert all(a & {"GENERAL_15_PLUS", group} for a in seen)
    assert any(group in a for a in seen)  # its own messages are in the mix too


@pytest.mark.parametrize("grade, age", [("grade9", 14), ("grade6", 11), ("grade1", 6), ("preschool", 5), (None, None)])
def test_below_grade_10_or_without_a_grade_there_is_no_daily_message(client, grade, age):
    headers = sign_in(client, age=age, grade=grade)
    calls = [client.get(TODAY, headers=headers), client.post(f"{TODAY}/open", headers=headers),
             client.post(f"{TODAY}/save", headers=headers), client.delete(f"{TODAY}/save", headers=headers),
             client.get("/api/daily-message/history", headers=headers)]
    for r in calls:
        assert r.status_code == 403 and r.json()["code"] == "daily_message_unavailable"
        assert "content" not in r.text
    with SessionLocal() as s:
        assert s.scalar(select(func.count()).select_from(UserDailyMessage)) == 0


def test_signed_out_requests_are_refused(client):
    assert client.get(TODAY).status_code == 401


def test_the_day_turns_at_midnight_in_vietnam_not_at_utc_midnight(client, auth, clock, monkeypatch):
    monkeypatch.setattr(settings, "daily_reset_timezone", "Asia/Ho_Chi_Minh")
    clock.t = datetime(2026, 11, 11, 16, 59, tzinfo=timezone.utc)  # 23:59 on the 11th in Vietnam
    before = client.get(TODAY, headers=auth).json()
    assert before["date"] == "2026-11-11"
    clock.t = datetime(2026, 11, 11, 17, 0, tzinfo=timezone.utc)  # 00:00 on the 12th in Vietnam, still the 11th in UTC
    after = client.get(TODAY, headers=auth).json()
    assert after["date"] == "2026-11-12" and after["message"]["id"] != before["message"]["id"]
    clock.t = datetime(2026, 11, 12, 6, 59, tzinfo=timezone.utc)  # 13:59 in Vietnam: the same day
    assert client.get(TODAY, headers=auth).json() == after


def test_ten_simultaneous_first_reads_store_one_message(client, auth):
    with ThreadPoolExecutor(max_workers=10) as pool:
        answers = [f.result() for f in [pool.submit(client.get, TODAY, headers=auth) for _ in range(10)]]
    assert {r.status_code for r in answers} == {200}
    assert len({r.json()["message"]["id"] for r in answers}) == 1
    assert len(rows()) == 1


# ---------------------------------------------------------------------------------------------------- open, save, history
def test_opening_keeps_the_message_and_the_first_time(client, auth, clock):
    before = client.get(TODAY, headers=auth).json()
    opened = client.post(f"{TODAY}/open", headers=auth).json()
    assert opened["opened"] is True and opened["message"] == before["message"]
    clock.advance(minutes=5)
    assert client.post(f"{TODAY}/open", headers=auth).json()["opened_at"] == opened["opened_at"]
    assert client.get(TODAY, headers=auth).json()["opened"] is True
    assert len(rows()) == 1


def test_opening_first_still_gives_the_days_message(client, auth):
    opened = client.post(f"{TODAY}/open", headers=auth).json()
    assert client.get(TODAY, headers=auth).json()["message"] == opened["message"]


def test_saving_is_idempotent_and_unsaving_keeps_the_day(client, auth, clock):
    client.post(f"{TODAY}/open", headers=auth)
    saved = [client.post(f"{TODAY}/save", headers=auth).json() for _ in range(5) if not clock.advance(seconds=1) is None]
    assert len({s["message"]["saved_at"] for s in saved}) == 1 and saved[0]["message"]["saved"] is True
    mine = client.get("/api/daily-message/history", headers=auth, params={"saved_only": True}).json()
    assert mine["total"] == 1 and len(mine["items"]) == 1
    unsaved = client.delete(f"{TODAY}/save", headers=auth).json()
    assert unsaved["message"]["saved"] is False and unsaved["message"]["id"] == saved[0]["message"]["id"]
    assert client.delete(f"{TODAY}/save", headers=auth).status_code == 200
    assert client.get("/api/daily-message/history", headers=auth, params={"saved_only": True}).json()["total"] == 0
    assert len(rows()) == 1


def test_opening_and_saving_give_no_exp_coins_or_streak(client, auth):
    me = client.get("/api/auth/me", headers=auth).json()
    client.get(TODAY, headers=auth)
    client.post(f"{TODAY}/open", headers=auth)
    client.post(f"{TODAY}/save", headers=auth)
    after = client.get("/api/auth/me", headers=auth).json()
    assert (after["xp"], after["level"], after["coins"], after["gems"]) == (me["xp"], me["level"], me["coins"], me["gems"])
    assert "streak" not in json.dumps(client.get(TODAY, headers=auth).json())


def test_history_lists_opened_days_newest_first_with_filters_and_pages(client, auth, clock):
    for n in range(7):
        client.get(TODAY, headers=auth)
        if n != 3:  # one day's card was never turned over
            client.post(f"{TODAY}/open", headers=auth)
        if n in (1, 5):
            client.post(f"{TODAY}/save", headers=auth)
        clock.advance(days=1)
    client.get(TODAY, headers=auth)  # today's card, not opened yet: not in the history
    page1 = client.get("/api/daily-message/history", headers=auth, params={"page_size": 4}).json()
    page2 = client.get("/api/daily-message/history", headers=auth, params={"page_size": 4, "page": 2}).json()
    assert page1["total"] == 6 and page1["has_more"] is True and page2["has_more"] is False
    dates = [i["date"] for i in page1["items"] + page2["items"]]
    assert dates == sorted(dates, reverse=True) and len(set(dates)) == 6
    assert dm.today().isoformat() not in dates
    assert client.get("/api/daily-message/history", headers=auth, params={"saved_only": True}).json()["total"] == 2
    category = page1["items"][0]["message"]["category"]
    filtered = client.get("/api/daily-message/history", headers=auth, params={"category": category}).json()
    assert filtered["total"] >= 1 and all(i["message"]["category"] == category for i in filtered["items"])
    assert client.get("/api/daily-message/history", headers=auth, params={"category": "LUCK"}).status_code == 422


def test_a_past_day_can_be_saved_and_unsaved_from_the_history(client, auth, clock):
    client.post(f"{TODAY}/open", headers=auth)
    day = dm.today().isoformat()
    clock.advance(days=1)
    assert client.post(f"/api/daily-message/{day}/save", headers=auth).json()["message"]["saved"] is True
    assert client.post(f"/api/daily-message/{day}/save", headers=auth).json()["message"]["saved"] is True
    assert client.delete(f"/api/daily-message/{day}/save", headers=auth).json()["message"]["saved"] is False
    assert client.post("/api/daily-message/2020-01-01/save", headers=auth).status_code == 404


def test_the_reminder_choice_is_saved_with_the_notification_settings(client, auth):
    body = {"version": 0, "settings": {"notifications": {"daily_message": True}}}
    saved = client.put("/api/world/preferences", headers=auth, json=body).json()["settings"]["notifications"]
    assert saved["daily_message"] is True and saved["enabled"] is True


# ---------------------------------------------------------------------------------------------------- the engine itself
D = date(2026, 11, 11)


def lib(n_per_category=10, audience=("GENERAL_15_PLUS",)):
    return [dm.Candidate(i * 100 + k, c, frozenset(audience)) for i, c in enumerate(dm.CATEGORIES) for k in range(n_per_category)]


def history_of(*shown):
    return [dm.Shown(D - timedelta(days=ago), mid, cat) for ago, mid, cat in shown]


def test_the_pick_is_the_same_for_the_same_user_and_day():
    library = lib()
    assert len({dm.choose(library, [], "WORKING", D, seed="7:2026-11-11").id for _ in range(20)}) == 1
    assert len({dm.choose(library, [], "WORKING", D, seed=f"{u}:2026-11-11").id for u in range(40)}) > 5


def test_messages_for_another_group_are_never_a_fallback():
    library = [dm.Candidate(1, "ENERGY", frozenset({"WORKING"})), dm.Candidate(2, "ENERGY", frozenset({"GRADE_10_12"}))]
    assert dm.choose(library, [], "STUDENT", D, seed="x") is None
    # Even when its only message was shown yesterday, a worker gets it again rather than a school one.
    assert dm.choose(library, history_of((1, 1, "ENERGY")), "WORKING", D, seed="x").id == 1


def test_a_third_day_running_of_one_category_is_avoided_when_others_remain():
    library = lib()
    shown = history_of((1, 0, "RECOVERY"), (2, 1, "RECOVERY"))
    for u in range(50):
        assert dm.choose(library, shown, "WORKING", D, seed=str(u)).category != "RECOVERY"
    # Two days apart is not a run.
    gap = history_of((1, 0, "RECOVERY"), (3, 1, "RECOVERY"))
    assert any(dm.choose(library, gap, "WORKING", D, seed=str(u)).category == "RECOVERY" for u in range(80))


def test_the_run_rule_gives_way_only_when_nothing_else_is_left():
    library = [dm.Candidate(1, "ENERGY", frozenset({"GENERAL_15_PLUS"})), dm.Candidate(2, "ENERGY", frozenset({"GENERAL_15_PLUS"})),
               dm.Candidate(3, "ENERGY", frozenset({"GENERAL_15_PLUS"}))]
    assert dm.choose(library, history_of((1, 1, "ENERGY"), (2, 2, "ENERGY")), "WORKING", D, seed="x").id == 3


def test_the_90_days_outrank_the_category_rule():
    # The only other category's message was shown 10 days ago: a third ENERGY day is better than repeating it.
    library = [dm.Candidate(1, "ENERGY", frozenset({"GENERAL_15_PLUS"})), dm.Candidate(2, "ENERGY", frozenset({"GENERAL_15_PLUS"})),
               dm.Candidate(3, "ENERGY", frozenset({"GENERAL_15_PLUS"})), dm.Candidate(4, "LET_GO", frozenset({"GENERAL_15_PLUS"}))]
    shown = history_of((1, 1, "ENERGY"), (2, 2, "ENERGY"), (10, 4, "LET_GO"))
    assert dm.choose(library, shown, "WORKING", D, seed="x").id == 3


def test_after_every_message_was_shown_one_rested_90_days_comes_back_never_a_recent_one():
    library = lib(n_per_category=1)  # 5 messages
    shown = history_of((200, 0, "RECOVERY"), (95, 100, "ENERGY"), (30, 200, "LET_GO"), (2, 300, "REFLECTION"), (1, 400, "CONNECTION"))
    picks = {dm.choose(library, shown, "WORKING", D, seed=str(u)).id for u in range(30)}
    assert picks <= {0, 100}
    # A pool smaller than 90 days: the least recently shown.
    shown = history_of((40, 0, "RECOVERY"), (30, 100, "ENERGY"), (20, 200, "LET_GO"), (2, 300, "REFLECTION"), (1, 400, "CONNECTION"))
    assert dm.choose(library, shown, "WORKING", D, seed="x").id == 0


def test_categories_shown_less_lately_come_up_more():
    library = lib()
    shown = [dm.Shown(D - timedelta(days=d), 0, "ENERGY") for d in range(3, 25)]
    picks = [dm.choose(library, shown, "WORKING", D, seed=str(u)).category for u in range(400)]
    assert picks.count("ENERGY") < 20 < min(picks.count(c) for c in dm.CATEGORIES if c != "ENERGY")


def test_a_message_weight_makes_it_likelier_within_its_category():
    library = [dm.Candidate(1, "ENERGY", frozenset({"GENERAL_15_PLUS"}), 1), dm.Candidate(2, "ENERGY", frozenset({"GENERAL_15_PLUS"}), 5)]
    picks = [dm.choose(library, [], "WORKING", D, seed=str(u)).id for u in range(600)]
    assert picks.count(2) > 3 * picks.count(1)


# ------------------------------------------------------------------------------------- the database behind "today"
def test_the_database_holds_the_whole_library_after_startup(client):
    """What the selection draws from: 500 active vi-VN messages, 100 per category (logged at every start)."""
    with SessionLocal() as s:
        assert dm.library_counts(s) == {"RECOVERY": 100, "ENERGY": 100, "LET_GO": 100, "REFLECTION": 100, "CONNECTION": 100}
        assert s.scalar(select(func.count()).select_from(DailyMessageDefinition)
                        .where(DailyMessageDefinition.active.is_(True), DailyMessageDefinition.locale == "vi-VN")) == 500


def test_a_first_read_of_the_day_creates_the_day_never_answers_without_a_message(client, auth):
    assert rows() == []
    answer = client.get(TODAY, headers=auth)
    assert answer.status_code == 200
    body = answer.json()
    assert body["opened"] is False and body["message"] is not None and body["message"]["content"]
    assert len(rows()) == 1
    assert client.get(TODAY, headers=auth).json() == body and len(rows()) == 1


def test_with_no_active_message_today_is_an_error_not_a_made_up_message(client, auth, caplog):
    with SessionLocal() as s:
        s.query(DailyMessageDefinition).update({DailyMessageDefinition.active: False})
        s.commit()
    answer = client.get(TODAY, headers=auth)
    assert answer.status_code == 503
    assert answer.json()["code"] == "daily_message_library_empty"
    assert rows() == []
    assert any("no daily message for user" in r.getMessage() for r in caplog.records)
