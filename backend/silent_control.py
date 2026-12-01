"""Manual Silent control word shared by Cloud and Modbus."""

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


def silent_word(baseline, enabled):
    desired = (baseline | SILENT_BIT) if enabled else (baseline & ~SILENT_BIT)
    if desired != baseline and baseline & ACTION_BITS:
        raise ValueError(
            "Manuelles Abtauen oder Heizen ist angefordert; Silent nicht gesendet"
        )
    return desired


def status_label(word):
    return "Aktiv" if word & SILENT_BIT else "Nicht Aktiv"
