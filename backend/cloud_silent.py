"""Source-backed WarmLink manual control word (FoxAir_Control c9c1e39)."""

CODE = "hanControl"
REGISTER = 1016
SILENT_BIT = 0x0002
ACTION_BITS = 0x0005


def control_word(value):
    if type(value) is int and 0 <= value <= 65535:
        return value
    if isinstance(value, str) and len(value) == 16 and set(value) <= {"0", "1"}:
        return int(value, 2)
    raise ValueError("Cloud liefert kein gültiges hanControl-Wort")
