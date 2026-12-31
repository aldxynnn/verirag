from app.services.auditor import Line, changes, scan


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
