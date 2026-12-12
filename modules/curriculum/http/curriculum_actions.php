<?php

require_once __DIR__ . '/support.php';
require_once __DIR__ . '/../services/CurriculumService.php';
require_once __DIR__ . '/../services/ArchiveCenterService.php';

$action = curriculum_http_action();
$service = new CurriculumService($conn);

try {
    switch ($action) {
        case 'list':
            curriculum_require_read('curriculum.view');
            json_response(true, 'Curricula loaded.', $service->list($_GET));

        case 'get':
            curriculum_require_read('curriculum.view');
            $id = DomainValidator::positiveId($_GET['id'] ?? null, 'Curriculum');
            json_response(true, 'Curriculum loaded.', ['curriculum' => $service->getForEdit($id)]);

        case 'copy_sources':
            curriculum_require_read('curriculum.view');
            $programId = DomainValidator::positiveId($_GET['academic_program_id'] ?? null, 'Academic program');
            json_response(true, 'Versions loaded.', ['versions' => $service->copySources($programId, curriculum_actor_id())]);

        case 'create':
            curriculum_require_mutation('curriculum.create');
            if (array_key_exists('first_version_label', $_POST)) require_permission('curriculum.version.create', true);
            $curriculum = $service->create($_POST, curriculum_actor_id());
            $message = 'Curriculum created.';
            if (isset($curriculum['copied'])) {
                $copied = $curriculum['copied'];
                $message = 'Curriculum created with ' . $copied['count'] . ($copied['count'] === 1 ? ' subject' : ' subjects') . ' copied.';
                if ($copied['skipped']) {
                    $n = count($copied['skipped']);
                    $message .= ' ' . $n . ($n === 1 ? ' subject was' : ' subjects were') . ' not copied because ' . ($n === 1 ? 'it is' : 'they are') . ' not assigned to '
                        . ($curriculum['program_code'] ?? 'this program') . ': ' . implode(', ', $copied['skipped']) . '.';
                }
            }
            json_response(true, $message, ['curriculum' => $curriculum], 201);

        case 'update':
            curriculum_require_mutation('curriculum.update');
            $id = DomainValidator::positiveId($_POST['id'] ?? null, 'Curriculum');
            $curriculum = $service->update($id, $_POST, curriculum_actor_id());
            json_response(true, 'Curriculum details saved.', ['curriculum' => $curriculum]);

        case 'archive':
            curriculum_require_mutation('curriculum.update');
            $id = DomainValidator::positiveId($_POST['id'] ?? null, 'Curriculum');
            (new ArchiveCenterService($conn))->archive('curriculum', $id, curriculum_actor_id());
            json_response(true, 'Curriculum archived.');

        default:
            json_response(false, 'Unknown action.', [], 400);
    }
} catch (Throwable $error) {
    curriculum_handle_error($error);
}
