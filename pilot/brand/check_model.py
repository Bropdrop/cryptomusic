"""Exercise workbook formulas in Calc, including stock, budget and no-redemption cases."""
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory

from openpyxl import load_workbook

from build_model import OUTPUT


def check(path, expected):
    workbook = load_workbook(path, data_only=True)
    budget, cases = workbook["Budget"], workbook["Sensitivity"]
    for sheet in workbook:
        for row in sheet:
            for cell in row:
                assert cell.data_type != "e", (path, sheet.title, cell.coordinate, cell.value)
    for ref, value in expected.items():
        assert budget[ref].value == value, (path, ref, value, budget[ref].value)
    assert budget["C31"].value <= budget["B12"].value / 100
    assert budget["B28"].value <= budget["B10"].value
    for i in range(10, 19):
        assert cases[f"E{i}"].value <= cases[f"D{i}"].value <= budget["B26"].value
        assert cases[f"F{i}"].value <= budget["C29"].value
    for model, base in (("B27", "D14"), ("B28", "E14"), ("C31", "F14"),
                        ("C38", "G14"), ("C40", "H14")):
        assert budget[model].value == cases[base].value, (path, model, base)
    print(path.name, "passed")


if __name__ == "__main__":
    plan = {"B24": 80, "B25": 52, "B26": 100, "B27": 52, "B28": 39,
            "C29": 350, "C30": 182, "C31": 136.5, "C32": 213.5,
            "C34": 1540, "C35": 1070, "C36": 9.75, "C37": 44.85,
            "C38": 2664.6, "C39": 2750, "C40": 68.32, "C41": 28.84}
    scenarios = {
        "base": ({}, plan),
        "no_uses": ({"B9": 0}, {"B28": 0, "C38": 2610, "C40": "N/A"}),
        "stock": ({"B10": 3}, {"B27": 3, "B28": 2, "C29": 10.5}),
        "budget": ({"B12": 1049}, {"B27": 2, "B28": 2, "C29": 7, "C32": 3.49}),
        "empty": ({"B12": 0}, {"B27": 0, "B28": 0, "C40": "N/A"}),
    }
    check(OUTPUT, plan)
    with TemporaryDirectory() as tmp:
        folder = Path(tmp)
        out = folder / "calc"
        out.mkdir()
        for name, (updates, _) in scenarios.items():
            model = load_workbook(OUTPUT)
            for ref, value in updates.items():
                model["Budget"][ref] = value
            model.save(folder / (name + ".xlsx"))
        subprocess.run(["soffice", "-env:UserInstallation=" + (folder / "profile").as_uri(),
                        "--headless", "--convert-to", "xlsx", "--outdir", str(out),
                        *map(str, folder.glob("*.xlsx"))], check=True, timeout=210)
        for name, (_, expected) in scenarios.items():
            check(out / (name + ".xlsx"), expected)
