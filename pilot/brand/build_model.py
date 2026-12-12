"""Create an editable planning model and cache its formula values with LibreOffice."""
from datetime import datetime
from pathlib import Path
import subprocess
import tempfile
from xml.etree import ElementTree as ET
from zipfile import ZipFile

import xlsxwriter
from openpyxl import load_workbook

HERE = Path(__file__).resolve().parent
OUTPUT = HERE / "economics.xlsx"
NAVY, GREEN, INK, PAPER = "#191A16", "#065649", "#191A16", "#F8F6EE"
MINT, PEACH, BLUE, WHITE = "#DBEFE3", "#FFE6D9", "#074FA9", "#FFFFFF"
DOLLARS = '"$"#,##0.00'
NUMBER = '#,##0'
RATE = '0.0%'


def build(path):
    with xlsxwriter.Workbook(path) as book:
        book.set_properties({"title": "Side B Coffee | Counter economics in CAD",
                             "author": "Stackbleed", "created": datetime(2026, 12, 12)})
        plan = book.add_worksheet("Budget")
        cases = book.add_worksheet("Sensitivity")

        def fmt(fg=INK, bg=WHITE, size=10, bold=False, **more):
            return book.add_format(dict(font_name="Calibri", font_size=size, bold=bold,
                                        font_color=fg, bg_color=bg, valign="vcenter",
                                        indent=1, **more))

        title = fmt(WHITE, NAVY, 20, True)
        subtitle = fmt(INK, PEACH, 10, True)
        section = fmt(WHITE, GREEN, 11, True)
        column = fmt(GREEN, MINT, 10, True)
        note = fmt(INK, PAPER, 10, text_wrap=True)
        money = fmt(GREEN, WHITE, 11, True, num_format=DOLLARS, align="right")
        result = fmt(INK, PAPER, 11, True, num_format=NUMBER, align="right")
        name = fmt(INK, WHITE, 10, True)
        emphasized = fmt(WHITE, GREEN, 11, True, num_format=DOLLARS, align="right")

        for sheet, last, widths in (
                (plan, "D", [30, 15, 17, 57]),
                (cases, "H", [17, 13, 13, 12, 11, 15, 16, 16])):
            sheet.set_tab_color("#FF6037" if sheet is plan else GREEN)
            sheet.hide_gridlines(2)
            sheet.set_paper(1)
            sheet.fit_to_pages(1, 1)
            sheet.set_margins(0.32, 0.32, 0.42, 0.5)
            sheet.set_footer("&LStackbleed    /    Cryptomusic&RPlanning assumptions only     ·     &P / &N",
                             {"margin": 0.24})
            sheet.center_horizontally()
            sheet.set_default_row(19)
            for i, width in enumerate(widths):
                sheet.set_column(i, i, width)
            heading = "01    Counter economics" if sheet is plan else "02    Sensitivity to participation"
            sheet.merge_range("A1:" + last + "1", heading + "     /     CAD", title)
            sheet.set_row(0, 40)
            sheet.merge_range("A2:" + last + "2",
                              "SIDE B COFFEE     /     Fictional campaign. All volumes, prices, rates and fees are hypotheses. No sales observed.",
                              subtitle)
            sheet.set_row(1, 25)

        def band(sheet, row, heading):
            sheet.merge_range(f"A{row}:" + ("D" if sheet is plan else "H") + str(row), heading, section)
            sheet.set_row(row - 1, 23)

        def description(sheet, row, text, height=31):
            sheet.merge_range(f"A{row}:" + ("D" if sheet is plan else "H") + str(row), text, note)
            sheet.set_row(row - 1, height)

        def editable(sheet, cell, value, low=0, high=10_000_000, percent=False):
            style = fmt(BLUE, "#EAF2FF", 11, True, num_format=RATE if percent else NUMBER, align="right")
            sheet.write_number(cell, value, style)
            sheet.data_validation(cell, {
                "validate": "decimal" if percent else "integer", "criteria": "between",
                "minimum": low, "maximum": 1 if percent else high, "ignore_blank": False,
                "error_title": "Check this input",
                "error_message": ("Use a percentage between 0% and 100%." if percent else
                                  f"Use a whole number between {low} and {high}.")})

        plan.freeze_panes(4, 1)
        plan.print_area("A1:D42")
        description(plan, 3, "Edit blue cells. Enter financial inputs as whole CAD cents. Column C displays dollars. "
                            "Forecasts combine both access routes and exclude taxes, refunds, waste and any incremental sales.", 32)
        plan.write_row("A4", ["Assumption", "Units / ¢", "CAD", "Basis"], column)

        def input_row(row, label, value, basis, unit="units", minimum=0):
            plan.write(f"A{row}", label, name)
            editable(plan, f"B{row}", value, minimum, percent=unit == "rate")
            if unit == "cents":
                plan.write_formula(f"C{row}", f"=B{row}/100", money)
            plan.write(f"D{row}", basis, note)

        def output(row, label, formula, basis, dollars=False):
            plan.write(f"A{row}", label, name)
            plan.write_formula(f"B{row}", "=" + formula, result)
            if dollars:
                plan.write_formula(f"C{row}", f"=B{row}/100", money)
            plan.write(f"D{row}", basis, note)

        band(plan, 5, "Invitation funnel    /    one initial hold per claiming session")
        input_row(6, "Eligible invitations", 100, "20 blocks × up to 5 guests in the proposed study.")
        input_row(7, "Open per invitation", .8, "Includes both direct and listener routes.", "rate")
        input_row(8, "Claim demand per open", .65, "Before stock limits. Includes fallback use.", "rate")
        input_row(9, "Redeem per hold", .75, "Assume a confirmed discount on an eligible order.", "rate")
        input_row(10, "Items available", 100, "Across both locations. Reconcile to the real count.")
        input_row(11, "Maximum value per item", 350, "One oatcake. Keep the same terms in both arms.", "cents", 1)
        input_row(12, "Face-value budget", 35000, "Only reserved and settled discounts count here.", "cents")
        input_row(13, "Fulfillment per item", 115, "Ingredient and packaging cost per delivered item.", "cents")

        band(plan, 14, "Resources    /    no contract or quote implied")
        input_row(15, "Creative setup hours", 6, "Copy, music and rehearsal.")
        input_row(16, "Technical setup hours", 16, "Configuration, training and checks. No POS build.")
        input_row(17, "Blended setup rate / h", 7000, "One planning rate for both types of work.", "cents")
        input_row(18, "Extra staff hours", 25, "20 blocks × 75 minutes for one additional host.")
        input_row(19, "Loaded staff rate / h", 3200, "Ordinary till coverage assumed available.", "cents")
        input_row(20, "Operations", 12000, "Printing, hosting and equipment for five days.", "cents")
        input_row(21, "Proposed fixed fee", 15000, "Illustrative service fee beyond the labour above.", "cents")
        input_row(22, "Proposed fee per use", 25, "Charged once per committed redemption.", "cents")

        band(plan, 23, "Volume and exposure    /    unit counts round to the nearest whole item")
        output(24, "Opens", "ROUND(B6*B7,0)", "Eligible invitations × open rate.")
        output(25, "Demand for holds", "ROUND(B24*B8,0)", "Opens × claim rate before caps.")
        output(26, "Effective capacity", "MIN(B10,INT(B12/B11))", "Lower of stock and fully funded units.")
        output(27, "First holds", "MIN(B25,B26)", "Conservative. No reuse of released capacity.")
        output(28, "Valid redemptions", "ROUND(B27*B9,0)", "First holds × redemption rate.")
        output(29, "Maximum face exposure", "B26*B11", "Maximum possible active plus settled face value.", True)
        output(30, "Face value held initially", "B27*B11", "If all first holds coexist before any release.", True)
        output(31, "Face value settled", "B28*B11", "Assumes every valid use settles at full value.", True)
        output(32, "Unused face budget", "B12-B31", "After all unused holds have expired.", True)

        band(plan, 33, "Cost to run    /    count fulfillment once, exclude the retail face value")
        output(34, "Setup cost", "(B15+B16)*B17", "Creative and technical labour.", True)
        output(35, "Fixed operating cost", "B18*B19+B20+B21", "Staff plus operations and fixed fee.", True)
        output(36, "Usage fees", "B28*B22", "Valid redemptions × proposed fee.", True)
        output(37, "Fulfillment", "B28*B13", "Actual item cost assumption × valid uses.", True)
        output(38, "Planned outlay", "SUM(B34:B37)", "Setup, operations, usage fees and fulfillment.", True)
        output(39, "Full-capacity outlay", "B34+B35+B26*(B22+B13)", "Assumes all funded units are redeemed.", True)
        for row, label, formula, basis in [
            (40, "Cost per valid redemption", "B38", "Includes one-time setup. No implied profit or lift."),
            (41, "Ongoing cost per use", "(B38-B34)", "Excludes setup. Keeps fixed operating cost.")]:
            plan.write(f"A{row}", label, name)
            plan.write_formula(f"B{row}", f'=IF(B28=0,"N/A",ROUND({formula}/B28,0))', result)
            plan.write_formula(f"C{row}", f'=IF(B28=0,"N/A",B{row}/100)', emphasized)
            plan.write(f"D{row}", basis, note)
        description(plan, 42, "Sensitivity tests vary claim and redemption rates. Zero redemptions leave fixed costs in place. "
                                "The face budget does not cover staffing, setup, service fees or fulfillment.", 32)

        cases.print_area("A1:H32")
        cases.freeze_panes(9, 1)
        description(cases, 3, "Edit the two low and high rates in blue. The centre case uses Budget. "
                               "Invitation volume, open rate, unit costs and the stock and funding limits stay fixed in this table.")
        band(cases, 4, "Rates to test    /    the middle case follows Budget")
        cases.write_row("A5", ["Case", "Claim", "Redeem"], column)
        cases.merge_range("D5:H5", "Definition", column)
        for i, label in enumerate(("Low", "Base", "High")):
            row = 6 + i
            cases.write(f"A{row}", label, name)
            if i == 1:
                for target, source in (("B7", "B8"), ("C7", "B9")):
                    cases.write_formula(target, "=Budget!" + source, fmt(GREEN, MINT, 11, True, num_format=RATE, align="right"))
            else:
                editable(cases, f"B{row}", [.35, None, .90][i], percent=True)
                editable(cases, f"C{row}", [.50, None, .95][i], percent=True)
            cases.merge_range(f"D{row}:H{row}", ("Set test bounds to match the planned audience.",
                                                 "Claim per open, then redeem per issued hold.",
                                                 "Update bounds when the base assumptions change.")[i], note)
        cases.write_row("A9", ["Claim / use", "Claim", "Redeem", "Holds", "Uses", "Face used", "Outlay", "Cost / use"], section)
        cases.set_row(8, 26)
        labels = ("Low", "Base", "High")
        for n in range(9):
            row = 10 + n
            a, b = divmod(n, 3)
            cases.set_row(row - 1, 23)
            background = MINT if n == 4 else PAPER if a % 2 == 0 else WHITE
            cases.write(f"A{row}", f"{labels[a]} / {labels[b]}", fmt(GREEN, background, 10, True))
            for col, num, formula in [
                    ("B", RATE, f"$B${6+a}"), ("C", RATE, f"$C${6+b}"),
                    ("D", NUMBER, f"MIN(ROUND(Budget!$B$24*B{row},0),Budget!$B$26)"),
                    ("E", NUMBER, f"ROUND(D{row}*C{row},0)"),
                    ("F", DOLLARS, f"E{row}*Budget!$B$11/100"),
                    ("G", DOLLARS, f"(Budget!$B$34+Budget!$B$35+E{row}*(Budget!$B$13+Budget!$B$22))/100"),
                    ("H", DOLLARS, f'IF(E{row}=0,"N/A",ROUND(G{row}*100/E{row},0)/100)')]:
                cases.write_formula(f"{col}{row}", "=" + formula,
                                    fmt(INK, background, 10, n == 4 or col == "H", num_format=num, align="right"))
        cases.conditional_format("H10:H18", {"type": "2_color_scale", "min_color": "#B9E8CC", "max_color": "#FFAD8F"})
        description(cases, 19, "Lower cost per valid use appears green, higher cost orange. "
                                "The highlighted middle row should match the Budget base case. N/A means no redemptions.")
        band(cases, 20, "What if demand exceeds capacity?")
        for row, label, formula, basis, format_ in [
                (21, "Demand above first-round capacity", "=MAX(0,Budget!B25-Budget!B26)", "Initial claims potentially unserved.", NUMBER),
                (22, "Unfunded stock", "=Budget!B10-Budget!B26", "Additional items blocked by the budget.", NUMBER),
                (23, "Face cap left at full capacity", "=(Budget!B12-Budget!B29)/100", "Excess or fractional funding.", DOLLARS),
                (24, "Fixed outlay even at zero uses", "=(Budget!B34+Budget!B35)/100", "Setup and fixed operating costs.", DOLLARS),
                (25, "Variable cost per valid use", "=(Budget!B13+Budget!B22)/100", "Usage fee and fulfillment cost.", DOLLARS),
                (26, "Outlay at a 25% higher item cost", "=(Budget!B38+Budget!B28*(ROUND(Budget!B13*1.25,0)-Budget!B13))/100", "Base uses at a higher fulfillment cost.", DOLLARS)]:
            cases.merge_range(f"A{row}:C{row}", label, name)
            cases.merge_range(f"D{row}:E{row}", "", result)
            cases.write_formula(f"D{row}", formula, fmt(GREEN, MINT, 11, True, num_format=format_, align="right"))
            cases.merge_range(f"F{row}:H{row}", basis, note)
            cases.set_row(row-1, 24)
        band(cases, 27, "Read this before a pilot decision")
        description(cases, 28, "Each scenario rounds demand to whole claims, applies the effective capacity, then rounds valid uses. "
                                "Expired or cancelled holds could be reallocated in the live service. No reuse is assumed here.", 35)
        description(cases, 29, "Costs are in Canadian dollars. Face used is the retail discount value settled at redemption. "
                                "Outlay counts delivery cost instead. Adding the two would overstate the expense.", 35)
        description(cases, 30, "Replace assumptions with signed quotes, staffing records, observed rates and reconciled uses. "
                                "Model each arm separately for planning only after deciding how to divide common costs and stock.", 35)
        description(cases, 31, "Do not infer incremental revenue, margin or unique customers. A verified discount is a service event "
                                "and the café employee attests that an eligible coffee is in the order.", 35)
        cases.merge_range("A32:H32", "CRYPTOMUSIC     /     STACKBLEED      •      SIDE B COFFEE    +    TWO COUNTERS", subtitle)


def recalc(path, folder):
    """Use a fresh local office profile so an open user session stays untouched."""
    out = folder / "calc"
    out.mkdir()
    # Remove XlsxWriter's placeholder zeros on a separate copy before calculation.
    copy = folder / "uncached.xlsx"
    load_workbook(path).save(copy)
    subprocess.run(["soffice", "-env:UserInstallation=" + (folder / "profile").as_uri(),
                    "--headless", "--convert-to", "xlsx", "--outdir", str(out), str(copy)],
                   check=True, timeout=100)
    return out / copy.name


def cache(path, recalculated, output):
    """Use the calculated numbers while keeping Excel formatting and validation."""
    ns = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
    with ZipFile(path) as source, ZipFile(recalculated) as calc, ZipFile(output, "w") as dest:
        for entry in source.infolist():
            data = source.read(entry)
            if entry.filename.startswith("xl/worksheets/sheet"):
                raw = ET.fromstring(data)
                values = {c.get("r"): c for c in ET.fromstring(calc.read(entry.filename)).iter(ns+"c")}
                for c in raw.iter(ns+"c"):
                    if c.find(ns+"f") is None:
                        continue
                    updated = values[c.get("r")]
                    assert updated.get("t", "n") == "n", (entry.filename, c.get("r"))
                    c.find(ns+"v").text = updated.findtext(ns+"v")
                data = ET.tostring(raw, encoding="utf-8", xml_declaration=True)
            dest.writestr(entry, data)


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        source = folder / OUTPUT.name
        build(source)
        cached = folder / "cached.xlsx"
        cache(source, recalc(source, folder), cached)
        assert load_workbook(cached, data_only=True)["Budget"]["B26"].value == 100
        OUTPUT.write_bytes(cached.read_bytes())
        print(OUTPUT)
