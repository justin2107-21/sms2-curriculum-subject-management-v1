<?php

require_once __DIR__ . '/support.php';
require_once __DIR__ . '/../services/CurriculumVersionService.php';
require_once __DIR__ . '/../services/CurriculumDetailsService.php';
require_once __DIR__ . '/../services/CurriculumRevisionService.php';

$action = curriculum_http_action();
$service = new CurriculumVersionService($conn);

try {
    switch ($action) {
        case 'clone_preview':
            curriculum_require_read('curriculum.version.clone');
            $sourceId = DomainValidator::positiveId($_GET['source_version_id'] ?? null, 'Reference version');
            $curriculumId = DomainValidator::positiveId($_GET['curriculum_id'] ?? null, 'Curriculum');
            json_response(true, 'Reference copy scope loaded.', ['preview'=>(new CurriculumRevisionService($conn))->preview($sourceId,$curriculumId)]);

        case 'clone_reference':
            curriculum_require_mutation('curriculum.version.clone');
            $result = (new CurriculumRevisionService($conn))->create($_POST,curriculum_actor_id());
            json_response(true, 'Editable curriculum revision created.', $result, 201);

        case 'list':
            curriculum_require_read('curriculum.view');
            $curriculumId = DomainValidator::positiveId($_GET['curriculum_id'] ?? null, 'Curriculum');
            json_response(true, 'Curriculum versions loaded.', $service->list($curriculumId, $_GET));

        case 'get':
            curriculum_require_read('curriculum.view');
            $id = DomainValidator::positiveId($_GET['id'] ?? null, 'Curriculum version');
            CurriculumReadScope::enforceVersion($conn, $id);
            json_response(true, 'Curriculum version loaded.', ['version' => $service->getForEdit($id)]);

        case 'details':
            // Edit details (Builder): curriculum and version details in one form, each part with its own lock reason.
            curriculum_require_read('curriculum.view');
            $id = DomainValidator::positiveId($_GET['curriculum_version_id'] ?? null, 'Curriculum version');
            CurriculumReadScope::enforceVersion($conn, $id);
            json_response(true, 'Details loaded.', ['details' => (new CurriculumDetailsService($conn))->form($id)]);

        case 'update_details':
            curriculum_require_mutation('curriculum.update');
            $id = DomainValidator::positiveId($_POST['curriculum_version_id'] ?? null, 'Curriculum version');
            $input = $_POST;
            unset($input['action'], $input['curriculum_version_id'], $input['_csrf_token']);
            json_response(true, 'Details saved.', ['details' => (new CurriculumDetailsService($conn))->save($id, $input, curriculum_actor_id())]);

        case 'builder_summary':
            curriculum_require_read('curriculum.view');
            $id = DomainValidator::positiveId($_GET['curriculum_version_id'] ?? null, 'Curriculum version');
            CurriculumReadScope::enforceVersion($conn, $id);
            json_response(true, 'Builder summary loaded.', ['summary' => $service->builderSummary($id)]);

        case 'create':
            curriculum_require_mutation('curriculum.version.create');
            $version = $service->create($_POST, curriculum_actor_id());
            json_response(true, 'Curriculum version created.', ['version' => $version], 201);

        case 'update':
        case 'rename':   // the earlier name of this action
            curriculum_require_mutation('curriculum.update');
            $id = DomainValidator::positiveId($_POST['id'] ?? null, 'Curriculum version');
            $version = $service->updateDetails($id, $_POST, curriculum_actor_id());
            json_response(true, 'Version details saved.', ['version' => $version]);

        default:
            json_response(false, 'Unknown action.', [], 400);
    }
} catch (Throwable $error) {
    curriculum_handle_error($error);
}
