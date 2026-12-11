"""Tests for SAUCE00 parsing and building."""

from backend.sauce import build_sauce_record, parse_sauce, strip_sauce


def test_build_and_parse_sauce_with_comments() -> None:
    payload = b"\x1b[2J\x1b[1;36mHello DOS ANSI!\x1b[0m"
    raw = build_sauce_record(
        payload,
        title="Test Ansimation",
        author="RadMan",
        group="ACiD",
        date="20261211",
        columns=80,
        lines=40,
        ice_color=True,
        font_name="IBM VGA",
        comments=["Line one comment", "Line two comment"],
    )

    record, payload_end = parse_sauce(raw)
    assert record is not None
    assert record.title == "Test Ansimation"
    assert record.author == "RadMan"
    assert record.group == "ACiD"
    assert record.formatted_date == "2026-12-11"
    assert record.columns == 80
    assert record.lines == 40
    assert record.ice_color is True
    assert record.font_name == "IBM VGA"
    assert record.comments == ["Line one comment", "Line two comment"]
    assert raw[:payload_end] == payload
    assert strip_sauce(raw) == payload


def test_parse_sauce_returns_none_when_absent() -> None:
    raw = b"\x1b[38;2;255;0;128mUTF8 ANSI\x1b[0m"
    record, payload_end = parse_sauce(raw)
    assert record is None
    assert payload_end == len(raw)
    assert strip_sauce(raw) == raw
