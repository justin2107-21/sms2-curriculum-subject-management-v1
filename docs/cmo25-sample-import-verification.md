# CHED CMO 25 s.2015 BSIT sample map: transcription verification

> **CHED CMO 25 s.2015 sample - reference, not BCP data**

Source file: `CMO-no.-25-s.-2015.pdf` (57 pages, scanned, no text layer), SHA-256
`AEB87088118D4341B8F8A173952E77B07AEA3ACD87D140770D73B4B2309FB6CF` (verified before reading).
Machine-readable result: [`source-data/ched-cmo25-2015-bsit-sample-map.json`](source-data/ched-cmo25-2015-bsit-sample-map.json).

## Page offset and regions

- **Printed page = PDF page (offset 0).** Checked on pages 17, 18, 19, 20, 21, 24, 26, 27, 28, 29, 30, 31, 32, 33, 34. Both numbers are stored on every row (they are identical).
- BSIT course list: printed pp.17-18 (starts at the bottom of p.17).
- BSIT sample program of study (year/semester placements): printed pp.20-21.
- BSIT curriculum map: **printed pp.28-34**. It starts at the title in the middle of p.28 and ends with PRAC101 on p.34.
  - The rows above the title on p.28 (CAP101, CAP102, "PRAC0 1") are the end of the **BSIS** map and are excluded.
  - BSCS map (pp.21-25) and BSIS map (pp.25-28) are not imported. No other program's rows are mixed into pp.28-34.

## Legend

CMO 25 prints no legend. The letters seen in BSIT cells are **I, E, D**. Interpretation (status **INTERPRETED**, not printed in CMO 25):
I = Introductory, E = Enabling, D = Demonstrative, per the CHED Handbook on Typology, OBE and ISA (2014), Part III, as supplied by the project owner (not independently checked against the Handbook).
The "I" is printed as a bare vertical bar.

## Counts

| Item | Count |
|---|---|
| Courses in the map | 29 |
| Courses total (map + list-only MS101) | 30 |
| Courses with a printed placement | 25 |
| Courses without a printed placement | 5 (HCI102, WS101, WS102, IPT102, SP102) |
| Sample learning outcomes (LOs) | 70 |
| Mapped cells importable (course level) | 184 |
| of which E / D (confident) | 126 / 45 (171) |
| of which I (alphabet-inferred) | 13 |
| UNREADABLE cells (not imported) | 9 |

IT column coverage (imported cells): IT01 19, IT02 21, IT03 18, IT04 13, IT05 12, IT06 16, IT07 23, IT08 8, IT09 11, IT10 11, IT11 13, IT12 14, IT13 5. Every column is covered.

## Attribution: course level

On pp.28-34 the IT columns are not cut by any horizontal rule inside a course block; each course shows one row of marks centred on the whole block. Confirmed for every multi-LO course, including the two-LO courses where the position distinguishes it (CC102, PF101, HCI102, CC104, CC105, IM101, IPT102). By contrast the BSIS map (e.g. p.27, IS104 and DM101) does print different marks per LO. **No BSIT course has per-LO marks**, so nothing is flattened.
Three courses are split by a page break (CC103, MS102, CAP102): the marks are printed in the first segment and the continuation LO rows are blank. They are stored at course level and flagged.

## Two passes and differences

- **Pass 1:** pages rendered at about 240 DPI, every cell read. 22 candidate glyphs were flagged (21 bars and one clipped D).
- **Pass 2:** pages 28-34 re-rendered at 300 DPI, IT columns cropped, every row re-read independently and compared with pass 1.
- **Differences:** none in any E, D or blank cell. Of the 22 flagged glyphs, 13 are clean single bars (imported as I, "alphabet-inferred") and 9 were downgraded to UNREADABLE after the 300 DPI view.
- Scan noise rejected: a dashed mark at the IT11/IT12 gridline on NET101 (ruling fragment); dotted fragments along the IT12/IT13 border on several pages.

### Alphabet-inferred I cells (please check by hand) — 13

| # | Course | IT column | Printed page |
|---|---|---|---|
| 1 | CC101 | IT03 | 28 |
| 2 | CC101 | IT10 | 28 |
| 3 | CC101 | IT12 | 28 |
| 4 | CC101 | IT13 | 28 |
| 5 | CC102 | IT01 | 28 |
| 6 | CC102 | IT07 | 28 |
| 7 | CC102 | IT09 | 28 |
| 8 | CC103 | IT10 | 28 |
| 9 | CC104 | IT01 | 29 |
| 10 | CC104 | IT07 | 29 |
| 11 | CC105 | IT10 | 29 |
| 12 | PF101 | IT06 | 30 |
| 13 | PF102 | IT06 | 30 |

### UNREADABLE cells (not imported) — 9

| Course | IT | Page | Why |
|---|---|---|---|
| CC101 | IT07 | 28 | bar with a small hook at the foot (could be L) |
| CC101 | IT11 | 28 | bar with a flag at the top-left (could be digit 1) |
| CC103 | IT02 | 28 | flagged stroke (could be digit 1) |
| CC103 | IT05 | 28 | short flagged tick |
| CC104 | IT09 | 29 | short mark with a dot/tick below (could be "!") |
| HCI101 | IT03 | 30 | broken stroke with a detached lower fragment (could be "!") |
| HCI101 | IT04 | 30 | stroke with a left tick near the top (could be digit 1) |
| HCI102 | IT08 | 30 | short stroke with a tick |
| CAP101 | IT13 | 33 | D-like mark clipped by the right border; not classifiable |

CAP102 IT13 and PRAC101 IT13 are clear D at 300 DPI and are imported as D.

## Cross-checks

- Units: the 26 courses present in both list and map agree except **PRAC101** (list 6, map 3) and **HCI102** (list blank, map 3, printed p.30).
- LO numbering is continuous in every course (70 LOs).
- Program-of-study semester totals from the placements (6, 9, 9, 12, 12, 9, 6, 6, 9 = 78) match the printed "IT Units" row where legible. This also supports PRAC101 = 6 units.
- 15 professional courses on the list (HCI101 ... CAP102) plus CC101-CC106 and 6 electives = 27 list entries; the map has 29 rows (26 shared, 3 map-only).
- Not transcribed in this task: the course-specification section (the CC100-CC105 vs CC101-CC106 numbering inconsistency reported earlier). It is not part of pp.17-34 and is not imported.

## Mismatches inside CHED's own data (recorded as printed, none merged silently)

| ID | Course(s) | Printed difference | Handling |
|---|---|---|---|
| M01 | MS101 | In the list and placed (p.21), no map row | import from list, no mapping |
| M02 | PF102, SP102, WS102 | In the map, not in the list | import from map |
| M03 | IM101 | list "Fundamentals of Database Systems" / map "ADVANCED Database Systems" | list title main, map title in note, flagged |
| M04 | PRAC101 | units 6 (list) / 3 (map) | store 6, map 3 in note, flagged |
| M05 | PRAC101 | "PRAC1 01" in map; "PRAC0 1" above the map is BSIS | stored PRAC101 |
| M06 | PF102 | program of study prints "PF 101 Event Driven Programming" | placed under PF102 by title (hyphen-normalised), flagged |
| M07 | HCI102 | list units blank | 3, cited p.30 |
| M08 | CAP101, CAP102, PRAC101 | map knowledge area blank | THS/PRC from list |
| M09 | CC101 | KA CP (list) / ITF (map) | store CP, map value in note |
| M10 | MS102 | prerequisite "MS101 and Statistics" | link MS101, keep text, "Statistics" in note |
| M11 | SP101 | "At least Junior Standing" | note only, no relation |
| M12-M15 | IPT102, MS102, PF101, WS101, HCI102 | small title differences list vs map | list title main, map title in note |
| M16 | CC103, MS102, CAP102 | block split across a page break | course level, flagged |
| M17 | HCI102, WS101, WS102, IPT102, SP102 | not placed in the program of study | no placement |

## Printed placements (pp.20-21)

| Year / term | Courses |
|---|---|
| 1 / 1st | CC101, CC102 |
| 1 / 2nd | HCI101, MS101, CC103 |
| 2 / 1st | CC104, PF101, PT101 |
| 2 / 2nd | CC105, MS102, NET101, IPT101 |
| 3 / 1st | IM101, NET102, SIA101, PF102 (printed "PF 101 Event Driven Programming") |
| 3 / 2nd | IAS101, SP101, CC106 |
| 3 / Summer | IAS102, CAP101 |
| 4 / 1st | SA101, CAP102 |
| 4 / 2nd | PRAC101, SIA102 |

## Printed prerequisites for CAP101, CAP102, PRAC101 (exactly)

- **CAP101**: "IAS10 1" over "CC10 6" (two course codes on two lines, no connector word) = IAS101, CC106.
- **CAP102**: "CAP1 01" = CAP101.
- **PRAC101**: "IAS" "101" "CC" "106" on separate lines (no connector word) = IAS101, CC106.

No "4th Year Standing" style text is printed in the BSIT map. "At least Junior Standing" appears only for SP101.

## Import counts (rehearsal on disposable clones of sms_db)

| Cells | Count |
|---|---|
| Imported (course-level mappings) | **184** |
| of which read with confidence (E 126 + D 45) | 171 |
| of which level inferred from the scan glyph (bar read as I; rationale says "Level inferred from scan glyph (legend not printed in CMO 25)") | 13 |
| **Not imported (UNREADABLE)** | **9** |

Also imported: 30 courses (14 reused BCP subjects with an exact code and normalised-title match, 16 reference-only subjects with the `CMO25-` prefix, flagged, inactive and archived), 25 printed placements (5 unplaced), 70 sample CLOs (no outcome alignment), 27 printed prerequisites, 93.0 total units (PRAC101 = 6 as printed on the list; the map's 3 is kept in the source note).
