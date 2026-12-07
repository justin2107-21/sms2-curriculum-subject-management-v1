<?php
// Subjects is merged into Academic Strand/Course Assignment. This address redirects (302) to its program list and keeps the
// search (q, or the former card search cf) and ?subject_id= (opens that subject). A former ?program_id= link opens that program instead.
require_once __DIR__ . '/../../../shared/bootstrap.php';
if (!is_authenticated()) { header('Location: ../../../auth/signin.php'); exit; }
$params = [];
$programId = filter_var($_GET['program_id'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
if ($programId !== false) {
    $params['program_id'] = $programId;
} else {
    $q = trim((string)($_GET['q'] ?? ($_GET['cf'] ?? '')));
    if ($q !== '') $params['q'] = mb_substr($q, 0, 100);
    $subjectId = filter_var($_GET['subject_id'] ?? '', FILTER_VALIDATE_INT, ['options' => ['min_range' => 1]]);
    if ($subjectId !== false) $params['subject_id'] = $subjectId;
}
header('Location: program_centric_assignment.php' . ($params ? '?' . http_build_query($params) : ''), true, 302);
exit;
