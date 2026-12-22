"""Zero-dependency Python stdlib PNG decoding, cropping, and pixel diff helpers."""

from __future__ import annotations

import hashlib
import struct
import zlib


def decode_png_rgba(png_bytes: bytes) -> tuple[int, int, bytes]:
    """Decode an 8-bit RGB or RGBA non-interlaced PNG using Python stdlib only."""
    if png_bytes[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError("Invalid PNG signature")
    pos = 8
    width = height = bit_depth = color_type = 0
    idat = bytearray()
    while pos < len(png_bytes):
        length, ctype = struct.unpack(">I4s", png_bytes[pos : pos + 8])
        data = png_bytes[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, comp, filt, interlace = struct.unpack(">IIBBBBB", data)
            if bit_depth != 8 or comp != 0 or filt != 0 or interlace != 0:
                raise ValueError(f"Unsupported PNG IHDR: depth={bit_depth} color={color_type} interlace={interlace}")
        elif ctype == b"IDAT":
            idat.extend(data)
        elif ctype == b"IEND":
            break
    if color_type not in (2, 6):
        raise ValueError(f"Unsupported PNG color_type={color_type}")
    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    raw = zlib.decompress(bytes(idat))
    out = bytearray(width * height * 4)
    prev = bytearray(stride)
    idx = 0
    for y in range(height):
        ftype = raw[idx]
        idx += 1
        row = bytearray(raw[idx : idx + stride])
        idx += stride
        if ftype == 1:  # Sub
            for i in range(bpp, stride):
                row[i] = (row[i] + row[i - bpp]) & 0xFF
        elif ftype == 2:  # Up
            for i in range(stride):
                row[i] = (row[i] + prev[i]) & 0xFF
        elif ftype == 3:  # Average
            for i in range(stride):
                left = row[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + ((left + prev[i]) >> 1)) & 0xFF
        elif ftype == 4:  # Paeth
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                p = a + b - c
                pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
                pr = a if (pa <= pb and pa <= pc) else (b if pb <= pc else c)
                row[i] = (row[i] + pr) & 0xFF
        elif ftype != 0:
            raise ValueError(f"Unsupported PNG filter type {ftype}")
        prev = row
        row_out = y * width * 4
        if bpp == 4:
            out[row_out : row_out + width * 4] = row
        else:
            for x in range(width):
                s = x * 3
                d = row_out + x * 4
                out[d : d + 4] = bytes((row[s], row[s + 1], row[s + 2], 255))
    return width, height, bytes(out)


def crop_rgba(rgba: bytes, width: int, height: int, rect: dict) -> tuple[int, int, bytes]:
    """Crop an RGBA buffer to {x, y, w, h}, clamped to image bounds."""
    x0 = max(0, min(width - 1, int(rect["x"])))
    y0 = max(0, min(height - 1, int(rect["y"])))
    cw = max(1, min(width - x0, int(rect["w"])))
    ch = max(1, min(height - y0, int(rect["h"])))
    out = bytearray(cw * ch * 4)
    for row in range(ch):
        src_off = ((y0 + row) * width + x0) * 4
        dst_off = row * cw * 4
        out[dst_off : dst_off + cw * 4] = rgba[src_off : src_off + cw * 4]
    return cw, ch, bytes(out)


def is_blank_rgba(rgba: bytes) -> bool:
    """Return True if every pixel in the RGBA buffer has identical RGB values."""
    if len(rgba) < 4:
        return True
    first = rgba[:3]
    for i in range(4, len(rgba), 4):
        if rgba[i : i + 3] != first:
            return False
    return True


def rgba_diff_pixels(a: bytes, b: bytes, channel_tol: int = 0) -> int:
    """Count pixels whose R, G, or B channel differs by more than channel_tol."""
    if len(a) != len(b):
        raise ValueError(f"RGBA length mismatch: {len(a)} != {len(b)}")
    diff = 0
    for i in range(0, len(a), 4):
        if (
            abs(a[i] - b[i]) > channel_tol
            or abs(a[i + 1] - b[i + 1]) > channel_tol
            or abs(a[i + 2] - b[i + 2]) > channel_tol
        ):
            diff += 1
    return diff


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()
