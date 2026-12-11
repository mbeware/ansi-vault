// Client-side SAUCE00 metadata parser for instant file preview before upload

import { CP437_TO_UNICODE } from "./cp437.js";

function decodeCp437Slice(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i += 1) {
    out += CP437_TO_UNICODE[bytes[i]] ?? " ";
  }
  return out.replace(/\0+$/, "").trim();
}

function readUInt16LE(bytes, offset) {
  return bytes[offset] | (bytes[offset + 1] << 8);
}

function readUInt32LE(bytes, offset) {
  return (
    (bytes[offset]) |
    (bytes[offset + 1] << 8) |
    (bytes[offset + 2] << 16) |
    (bytes[offset + 3] << 24)
  ) >>> 0;
}

export function parseSauceFromBytes(bytes) {
  if (!bytes || bytes.length < 128) {
    return { sauce: null, payload: bytes };
  }

  const sauceOffset = bytes.length - 128;
  const sig = String.fromCharCode(...bytes.slice(sauceOffset, sauceOffset + 7));
  if (sig !== "SAUCE00") {
    return { sauce: null, payload: bytes };
  }

  const title = decodeCp437Slice(bytes.slice(sauceOffset + 7, sauceOffset + 42));
  const author = decodeCp437Slice(bytes.slice(sauceOffset + 42, sauceOffset + 62));
  const group = decodeCp437Slice(bytes.slice(sauceOffset + 62, sauceOffset + 82));
  const date = decodeCp437Slice(bytes.slice(sauceOffset + 82, sauceOffset + 90));
  const fileSize = readUInt32LE(bytes, sauceOffset + 90);
  const dataType = bytes[sauceOffset + 94];
  const fileType = bytes[sauceOffset + 95];
  const tinfo1 = readUInt16LE(bytes, sauceOffset + 96);
  const tinfo2 = readUInt16LE(bytes, sauceOffset + 98);
  const tinfo3 = readUInt16LE(bytes, sauceOffset + 100);
  const tinfo4 = readUInt16LE(bytes, sauceOffset + 102);
  const commentsCount = bytes[sauceOffset + 104];
  const tflags = bytes[sauceOffset + 105];
  const fontName = decodeCp437Slice(bytes.slice(sauceOffset + 106, sauceOffset + 128));

  let payloadEnd = sauceOffset;
  const comments = [];

  if (commentsCount > 0) {
    const comntSize = 5 + commentsCount * 64;
    const comntOffset = sauceOffset - comntSize;
    if (comntOffset >= 0) {
      const comntSig = String.fromCharCode(...bytes.slice(comntOffset, comntOffset + 5));
      if (comntSig === "COMNT") {
        payloadEnd = comntOffset;
        for (let i = 0; i < commentsCount; i += 1) {
          const lineStart = comntOffset + 5 + i * 64;
          comments.push(decodeCp437Slice(bytes.slice(lineStart, lineStart + 64)));
        }
      }
    }
  }

  if (payloadEnd > 0 && bytes[payloadEnd - 1] === 0x1a) {
    payloadEnd -= 1;
  }

  return {
    sauce: {
      title,
      author,
      group,
      date,
      formatted_date:
        date.length === 8 && /^\d{8}$/.test(date)
          ? `${date.slice(0, 4)}-${date.slice(4, 6)}-${date.slice(6, 8)}`
          : date,
      file_size: fileSize,
      data_type: dataType,
      file_type: fileType,
      columns: tinfo1 > 0 ? tinfo1 : 80,
      lines: tinfo2 > 0 ? tinfo2 : 25,
      tinfo3,
      tinfo4,
      tflags,
      ice_color: Boolean(tflags & 0x01),
      font_name: fontName,
      comments,
    },
    payload: bytes.slice(0, payloadEnd),
  };
}
