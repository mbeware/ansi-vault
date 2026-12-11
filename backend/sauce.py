"""SAUCE (Standard Architecture for Universal Comment Extensions) v00 parser and builder."""

from __future__ import annotations

from dataclasses import asdict, dataclass
import struct
from typing import Any

SAUCE_ID = b"SAUCE00"
COMNT_ID = b"COMNT"
SAUCE_SIZE = 128
COMNT_LINE_SIZE = 64
EOF_MARKER = 0x1A


@dataclass(slots=True)
class SauceRecord:
    """Parsed SAUCE v00 metadata record."""

    title: str = ""
    author: str = ""
    group: str = ""
    date: str = ""
    file_size: int = 0
    data_type: int = 1
    file_type: int = 1
    tinfo1: int = 80
    tinfo2: int = 25
    tinfo3: int = 0
    tinfo4: int = 0
    comments_count: int = 0
    tflags: int = 0
    font_name: str = ""
    comments: list[str] | None = None

    @property
    def ice_color(self) -> bool:
        """Whether non-blink iCE color mode (16 background colors) is enabled."""
        return bool(self.tflags & 0x01)

    @property
    def columns(self) -> int:
        """Suggested terminal column width from TInfo1 (defaults to 80)."""
        return self.tinfo1 if self.tinfo1 > 0 else 80

    @property
    def lines(self) -> int:
        """Suggested terminal line count from TInfo2 (defaults to 25)."""
        return self.tinfo2 if self.tinfo2 > 0 else 25

    @property
    def formatted_date(self) -> str:
        """Format CCYYMMDD date into ISO CCYY-MM-DD when valid."""
        if len(self.date) == 8 and self.date.isdigit():
            return f"{self.date[:4]}-{self.date[4:6]}-{self.date[6:8]}"
        return self.date

    def to_dict(self) -> dict[str, Any]:
        """Serialize SAUCE record into a JSON-friendly dictionary."""
        data = asdict(self)
        data["ice_color"] = self.ice_color
        data["columns"] = self.columns
        data["lines"] = self.lines
        data["formatted_date"] = self.formatted_date
        data["comments"] = self.comments or []
        return data


def _decode_cp437_field(raw: bytes) -> str:
    """Decode fixed-width CP437 SAUCE string, stripping trailing nulls and spaces."""
    return raw.rstrip(b"\x00 ").decode("cp437", errors="replace").strip()


def _encode_cp437_field(text: str, length: int, pad_byte: bytes = b" ") -> bytes:
    """Encode a string into a fixed-length CP437 field."""
    encoded = text.encode("cp437", errors="replace")[:length]
    return encoded.ljust(length, pad_byte)


def parse_sauce(data: bytes) -> tuple[SauceRecord | None, int]:
    """Parse a SAUCE00 record from raw file bytes.

    Returns (SauceRecord, payload_end_offset). When no valid SAUCE00 record
    exists, returns (None, len(data)).
    """
    if len(data) < SAUCE_SIZE:
        return None, len(data)

    sauce_offset = len(data) - SAUCE_SIZE
    block = data[sauce_offset:]
    if block[:7] != SAUCE_ID:
        return None, len(data)

    (
        title_raw,
        author_raw,
        group_raw,
        date_raw,
        file_size,
        data_type,
        file_type,
        tinfo1,
        tinfo2,
        tinfo3,
        tinfo4,
        comments_count,
        tflags,
        font_raw,
    ) = struct.unpack("<35s20s20s8sIBBHHHHBB22s", block[7:])

    payload_end = sauce_offset
    comments: list[str] = []

    if comments_count > 0:
        comnt_block_size = len(COMNT_ID) + comments_count * COMNT_LINE_SIZE
        comnt_offset = sauce_offset - comnt_block_size
        if comnt_offset >= 0 and data[comnt_offset : comnt_offset + len(COMNT_ID)] == COMNT_ID:
            payload_end = comnt_offset
            lines_start = comnt_offset + len(COMNT_ID)
            for idx in range(comments_count):
                start = lines_start + idx * COMNT_LINE_SIZE
                line = _decode_cp437_field(data[start : start + COMNT_LINE_SIZE])
                comments.append(line)

    if payload_end > 0 and data[payload_end - 1] == EOF_MARKER:
        payload_end -= 1

    record = SauceRecord(
        title=_decode_cp437_field(title_raw),
        author=_decode_cp437_field(author_raw),
        group=_decode_cp437_field(group_raw),
        date=_decode_cp437_field(date_raw),
        file_size=file_size,
        data_type=data_type,
        file_type=file_type,
        tinfo1=tinfo1,
        tinfo2=tinfo2,
        tinfo3=tinfo3,
        tinfo4=tinfo4,
        comments_count=comments_count,
        tflags=tflags,
        font_name=font_raw.split(b"\x00", 1)[0].decode("cp437", errors="replace").strip(),
        comments=comments,
    )
    return record, payload_end


def strip_sauce(data: bytes) -> bytes:
    """Return file bytes with any trailing EOF marker, COMNT block, and SAUCE record removed."""
    _, payload_end = parse_sauce(data)
    return data[:payload_end]


def build_sauce_record(
    payload: bytes,
    *,
    title: str = "",
    author: str = "",
    group: str = "",
    date: str = "",
    columns: int = 80,
    lines: int = 25,
    ice_color: bool = False,
    font_name: str = "IBM VGA",
    comments: list[str] | None = None,
) -> bytes:
    """Append a valid EOF marker, optional COMNT block, and SAUCE00 record to payload."""
    clean_comments = (comments or [])[:255]
    tflags = 0x01 if ice_color else 0x00

    chunks = [payload]
    if not payload.endswith(bytes([EOF_MARKER])):
        chunks.append(bytes([EOF_MARKER]))

    if clean_comments:
        chunks.append(COMNT_ID)
        for line in clean_comments:
            chunks.append(_encode_cp437_field(line, COMNT_LINE_SIZE))

    sauce_body = struct.pack(
        "<7s35s20s20s8sIBBHHHHBB22s",
        SAUCE_ID,
        _encode_cp437_field(title, 35),
        _encode_cp437_field(author, 20),
        _encode_cp437_field(group, 20),
        _encode_cp437_field(date, 8),
        len(payload),
        1,  # DataType: Character
        1,  # FileType: ANSi
        columns,
        lines,
        0,
        0,
        len(clean_comments),
        tflags,
        _encode_cp437_field(font_name, 22, b"\x00"),
    )
    chunks.append(sauce_body)
    return b"".join(chunks)
