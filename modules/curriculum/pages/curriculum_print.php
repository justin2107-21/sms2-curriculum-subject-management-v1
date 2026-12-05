<?php
require_once __DIR__ . '/../../../shared/bootstrap.php';

if (!is_authenticated()) {
    header('Location: ../../../auth/signin.php');
    exit;
}
require_permission('curriculum_export.view');
require_once __DIR__ . '/../services/CurriculumExportService.php';
require_once __DIR__ . '/../services/CurriculumReadScope.php';
if (!CurriculumReadScope::exportAllowed(authorization_connection(), $_GET['curriculum_version_id'] ?? null)) {
    http_response_code(403);
    require __DIR__ . '/../../../shared/access_denied.php';
    exit;
}

try {
    $service = new CurriculumExportService(authorization_connection());
    $report = $service->dataset($_GET);
    if ((int)$report['summary']['total_subjects'] > 0) {
        $service->recordPrintGeneration($report);
    }
} catch (DomainValidationException $error) {
    http_response_code(422);
    echo 'The selected curriculum export context is invalid.';
    exit;
} catch (DomainNotFoundException $error) {
    http_response_code(404);
    echo 'The selected curriculum version was not found.';
    exit;
} catch (Throwable $error) {
    log_application_error('Curriculum print view failed', $error);
    http_response_code(500);
    echo 'Unable to prepare the curriculum document at this time.';
    exit;
}

$context = $report['context'];
$exportCssVersion = (int)filemtime(__DIR__ . '/../assets/curriculum-export.css');
?>
<!DOCTYPE html>
<html lang="en">
<head>
  <?php require __DIR__ . '/../../../shared/favicon.php'; ?>
  <meta charset="UTF-8"/>
  <meta name="viewport" content="width=device-width, initial-scale=1.0"/>
  <title><?= htmlspecialchars((string)$context['curriculum_code'], ENT_QUOTES, 'UTF-8') ?> Curriculum</title>
  <link rel="stylesheet" href="../../../css/csms-typography.css"/>
  <link rel="stylesheet" href="../assets/curriculum-export.css?v=<?= $exportCssVersion ?>"/>
</head>
<body class="export-print-body">
  <nav class="export-screen-toolbar" aria-label="Print controls">
    <a href="curriculum_export.php">Back to Curriculum Export</a>
    <button type="button" onclick="window.print()">Print / Save as PDF</button>
  </nav>
  <?php if (!$report['summary']['total_subjects']): ?>
    <div class="export-empty-state"><p>No mapped subjects were found for the selected export scope.</p></div>
  <?php else: ?>
  <div class="export-canvas"><?= CurriculumDocument::html($report, '../../../images/BCP_LOGO.png') ?></div>
  <?php endif; ?>
</body>
</html>
