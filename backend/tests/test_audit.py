import pytest
from app.services.auditor import Line, changes, combined_scan, parse_verdict, scan


def line(doc: str, text: str) -> Line:
    return Line(doc, doc, 1, doc, text)


def test_detect_discrepancies_and_expiry() -> None:
    findings = scan(
        [
            line("a", "Jatah cuti tahunan selama 12 hari."),
            line("b", "Jatah cuti tahunan selama 14 hari."),
            line("c", "Kontrak berlaku hingga 31 Desember 2020."),
        ]
    )
    assert [r["kind"] for r in findings] == ["Konflik", "Kedaluwarsa"]
    assert len(findings[0]["refs"]) == 2
    assert not scan(
        [line("a", "Karyawan mendapat cuti 14 hari."), line("b", "Masa percobaan 3 bulan.")]
    )


def test_claim_and_change() -> None:
    x = line("a", "Karyawan tetap berhak atas cuti tahunan selama 12 hari.")
    y = line("b", "Karyawan tetap berhak atas cuti tahunan selama 14 hari.")
    assert scan([x], "Cuti tahunan 12 hari")[0]["kind"] == "Didukung"
    assert scan([x], "Cuti tahunan 20 hari")[0]["kind"] == "Bertentangan"
    assert scan([x, y], "Cuti tahunan 12 hari")[0]["kind"] == "Bukti beragam"
    assert scan([x], "Biaya transportasi Rp500.000")[0]["kind"] == "Tanpa bukti"
    assert changes([x], [y])[0]["kind"] == "Diubah"
    assert changes([x], [])[0]["kind"] == "Dihapus"
    assert changes([], [y])[0]["kind"] == "Ditambahkan"
    assert not changes([x], [x])


def test_gemini_citations_and_duplicate_conflicts() -> None:
    lines = [
        line("a", "Jatah cuti tahunan selama 12 hari."),
        line("b", "Jatah cuti tahunan selama 14 hari."),
    ]
    assert len(combined_scan(lines, [])) == 1
    rows = parse_verdict(
        '{"items":[{"kind":"Konflik","title":"Cuti","detail":"Beda","indices":[1,0]}]}', lines, ""
    )
    assert rows[0]["refs"][0]["quote"] == lines[1].quote
    assert len(combined_scan(lines, rows)) == 1
    with pytest.raises(ValueError):
        parse_verdict('{"items":[{"kind":"Konflik","indices":[0,99]}]}', lines, "")
    with pytest.raises(ValueError):
        parse_verdict('{"items":[{"kind":"Didukung","indices":[-1]}]}', lines, "Cuti 30 hari")
