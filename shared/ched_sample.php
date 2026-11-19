<?php
// Label text and the record_source flag for the CHED CMO 25 s.2015 BSIT sample reference.
// This file intentionally contains NO course data: all codes, titles, units, prerequisites and
// mapping cells live in docs/source-data/ched-cmo25-2015-bsit-sample-map.json and the database.

const CHED_SAMPLE_RECORD_SOURCE = 'cmo25_2015_sample';
const CHED_SAMPLE_LABEL = 'CHED CMO 25 s.2015 sample - reference, not BCP data';
const CHED_SAMPLE_ALIGNMENT_NOTE = 'Planned/sample alignment, not measured attainment.';
const CHED_SAMPLE_LEVEL_LABEL = 'CHED sample level as printed (I/E/D)';
const CHED_SAMPLE_LEVEL_TOOLTIP = 'Not defined in CMO 25. Read as Introductory / Enabling / Demonstrative per the CHED Handbook on Typology, OBE and ISA (2014), Part III curriculum map description. Interpreted, not printed in CMO 25.';
const CHED_SAMPLE_INFERRED_NOTE = 'Level inferred from scan glyph (legend not printed in CMO 25).';

/** True when a curriculum_versions row (array) is the CHED sample reference. */
function ched_sample_is_version(array $version): bool
{
    return ($version['record_source'] ?? null) === CHED_SAMPLE_RECORD_SOURCE;
}
