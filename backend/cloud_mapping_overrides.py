"""Web corrections and compatibility checks for the pinned Cloud catalog."""

from backend.catalog import temperature_difference_unit

PUMP_REGISTERS = {2115: "2115", 2116: "2116"}


def cloud_register_unit(register: int | None, unit: str) -> str:
    # H10 is the Modbus unit address. WarmLink labels it as a temperature.
    return "" if register == 1024 else temperature_difference_unit(register, unit)


def normalize_catalog(rows):
    result = [dict(row) for row in rows]
    for row in result:
        if "unit" in row:
            row["unit"] = cloud_register_unit(row.get("register"), row["unit"])

    # The pinned desktop resolver provides these confirmed, read-only aliases.
    # Fail the export if its contract changes; never synthesize a missing grant.
    indexed = {row["code"]: row for row in result}
    for register, code in PUMP_REGISTERS.items():
        row = indexed.get(code, {})
        if (
            row.get("register") != register
            or row.get("confidence") != "confirmed"
            or row.get("kind") != "live"
            or row.get("unit") != "%"
            or row.get("write_allowed") is not False
            or row.get("write_code") is not None
        ):
            raise ValueError(f"Invalid upstream pump mapping: {code}")
    return result
