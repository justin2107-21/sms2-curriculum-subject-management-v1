<?php
// The one rule for a graduate outcome's coverage status, used by the Graduate Outcomes tab, exports and the dashboard.
//   incomplete   : a coverage review recorded as incomplete (a link change also resets a complete review to this)
//   unmapped     : no subject is linked
//   not_assessed : linked to subjects, no coverage review recorded yet
//   mapped       : linked to subjects and reviewed as complete
final class OutcomeCoverageStatus
{
    public static function of(?string $assessmentState, int $linkCount): string
    {
        if ($assessmentState === 'incomplete') return 'incomplete';
        if ($linkCount <= 0) return 'unmapped';
        if ($assessmentState === null || $assessmentState === '') return 'not_assessed';
        return 'mapped';
    }
}
