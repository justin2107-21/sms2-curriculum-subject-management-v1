<?php

/**
 * Server-side guard for typed CIMF questions. It runs before anything else and never calls an AI service.
 *   records : a question about the current page's stored records (answered by server queries)
 *   guide   : a question about how CSMS works (answered only from the system guide)
 *   refuse  : everything else, including any request to change, delete, approve or submit something
 */
final class CIMFScope
{
    public const REFUSAL = 'I can only answer about this page.';
    public const MAX_LENGTH = 600;

    private const MUTATIONS = 'delete|remove|erase|drop|clear|wipe|approve|reject|return|submit|resubmit|update|change|edit|modify|set|create|add|insert|assign|unassign|map|unmap|link|unlink|archive|restore|save|rename|move|publish|reset|disable|enable|activate|deactivate|mark|fix|apply|upload|import';
    private const OFF_TOPIC = '/^(?:write|compose|draft|generate|translate|rewrite|paraphrase|tell me a|give me a (?:poem|story|joke|recipe|essay|letter|email))\b|\b(?:poem|joke|essay|recipe|lyrics|story|weather|stock price|facebook|google|youtube|tiktok|moodle|canvas|excel|python|javascript)\b|\b(?:what do you think|your opinion|do you (?:like|prefer|think|feel)|which is better)\b/';
    private const VOCABULARY = '/\b(?:csms|cimf|curricul\w*|subjects?|units?|prerequisites?|pre-requisites?|co-?requisites?|electives?|outcomes?|clos?|compliance|validat\w*|check(?:s|ed|ing| now)?|ched|deped|cmo|rules?|sources?|equivalen\w*|weights?|weighting|grad(?:e|ing)|template|export\w*|versions?|drafts?|approv\w*|submi\w*|return(?:ed)?|review\w*|workflow|roles?|permissions?|acad\w*|office|faculty|staff|admin\w*|programs?|strands?|placements?|semesters?|terms?|year level|dashboard|audit|accounts?|users?|sign[- ]?in|log ?in|password|archiv\w*|assign\w*|history|builder|mapping|module|page|met|cannot determine)\b/';

    /** Records intents, most specific first. */
    private const INTENTS = [
        'review_brief' => '/\breview brief\b|\bsubmitt(?:ed|er)\b|\bwho submitted\b/',
        'assignment_review' => '/\bunassigned\b|\bnot (?:in|placed in) (?:a|any) curricul\w*|\bno program\b|\bnot assigned\b|\bassignments?\b/',
        'chain' => '/\bchain\b|\bdepends? on\b/',
        'conflicts' => '/\bconflicts?\b|\bsequenc\w*|\bcircular\b|\bpre-?requisites?\b/',
        'need_template' => '/\bweight\w*|\btemplates?\b/',
        'unmapped' => '/\boutcomes?\b|\bunmapped\b|\bmapped\b/',
        'compare_versions' => '/\bcompare\b|\bdifferen\w*|\bchanged since\b/',
        'term_load' => '/\bterm load\b|\bunits?\b|\bsemesters?\b|\bper term\b|\bhow many subjects\b|\bplacements?\b/',
        'explain_results' => '/\bcompliance\b|\bchecks?\b|\bnot met\b|\bcannot determine\b|\bfail(?:ed|s|ing)?\b|\brules?\b|\bresults?\b/',
        'readiness' => '/\bready\b|\breadiness\b|\bblock\w*|\bcan (?:this|it|i) .*submit\w*|\bbefore (?:i )?submi\w*|\bmissing\b|\bto fix\b/',
        'second_opinion' => '/\bequivalen\w*|\bsimilar\w*|\bsame subject\b|\bpair\b/',
        'attention' => '/\battention\b|\bwaiting\b|\bpending\b|\bto ?do\b|\bmy (?:drafts|queue|work)\b|\bsummar\w*/',
    ];

    public static function normalize(string $question): string
    {
        return trim((string)preg_replace('/\s+/', ' ', mb_strtolower($question)));
    }

    /** True when the text asks CIMF to change something (a how/who/what question about an action does not). */
    public static function asksToChange(string $question): bool
    {
        $text = self::normalize($question);
        $verbs = '(?:' . self::MUTATIONS . ')';
        foreach (preg_split('/[.?!;\n]+|,\s*(?=(?:then|and|please)\b)|\b(?:and then|then|and)\b(?=\s+' . $verbs . '\b)/', $text) ?: [] as $clause) {
            $clause = trim((string)preg_replace('/^(?:(?:please|pls|kindly|ok(?:ay)?|now|then|and|also|just|hey|hi|cimf|go ahead and|i (?:want|need|would like) (?:you )?to|let\'s|lets)[\s,]+)+/', '', trim($clause)));
            if ($clause === '') continue;
            if (preg_match('#^' . $verbs . '(?:\b|/)#', $clause)) return true;
            if (preg_match('/^(?:can|could|will|would) (?:you|u) (?:please )?(?:\w+ ){0,2}?' . $verbs . '\b/', $clause)) return true;
            if (preg_match('/\b(?:for me|on my behalf)\b/', $clause) && preg_match('/\b' . $verbs . '\b/', $clause)) return true;
        }
        return false;
    }

    /** @param string[] $pageIntents records intents the current page can answer */
    public static function classify(string $question, array $pageIntents): array
    {
        $text = self::normalize($question);
        $refuse = ['kind' => 'refuse', 'intent' => null];
        if ($text === '' || mb_strlen($text) > self::MAX_LENGTH || self::asksToChange($text) || preg_match(self::OFF_TOPIC, $text)) return $refuse;
        if (!preg_match(self::VOCABULARY, $text) && !preg_match('/\b(?:ready|attention|waiting|pending|conflicts?|missing|unmapped|block\w*)\b/', $text)) return $refuse;
        // "How does ...", "Who ...", "What does X do" are about the system; "this version", "how many", "which ..." are about the records.
        $aboutRecords = preg_match('/\b(?:how many|which|list|show|find|is this|are (?:there|any)|this (?:version|curriculum|page|program|strand|subject|pair|dashboard)|these|my|here|right now|today|still)\b/', $text)
            || preg_match('/^(?:is|are) .*\bready\b|^why (?:is|are|did)\b|^what(?:\'s| is| are) (?:missing|blocking|unmapped|waiting|pending|not met)\b|^what needs\b/', $text);
        $aboutSystem = preg_match('/^(?:who|how (?:do|does|can|is|are)(?! many)|what (?:does|do|is a|is an|is the (?:difference|workflow)|happens)|can (?:a |an |the )?(?:staff|admin|faculty|acad|super)|where (?:do|can|is the)|when (?:can|does|is))\b/', $text)
            && !preg_match('/\b(?:this (?:version|curriculum|subject|pair)|here)\b/', $text);
        if ($aboutRecords && !$aboutSystem) {
            foreach (self::INTENTS as $intent => $pattern) {
                if (in_array($intent, $pageIntents, true) && preg_match($pattern, $text)) return ['kind' => 'records', 'intent' => $intent];
            }
            // A page's own summary card answers the neighbouring questions it contains (readiness covers weighting, outcomes, conflicts, checks).
            if (in_array('readiness', $pageIntents, true) && preg_match('/\b(?:weight\w*|outcomes?|unmapped|conflicts?|pre-?requisites?|compliance|checks?|submi\w*|ready|missing)\b/', $text)) return ['kind' => 'records', 'intent' => 'readiness'];
            return $refuse;
        }
        return preg_match(self::VOCABULARY, $text) ? ['kind' => 'guide', 'intent' => null] : $refuse;
    }
}
