<?php

require_once __DIR__ . '/support.php';
require_once __DIR__ . '/../services/SubjectService.php';
require_once __DIR__ . '/../services/ArchiveCenterService.php';
require_once __DIR__ . '/../services/ProgramSubjectAssignmentService.php';
require_once __DIR__ . '/../services/ElectivesWorkspaceService.php';
require_once __DIR__ . '/../services/SubjectEquivalencyService.php';

$action = curriculum_http_action();
$service = new SubjectService($conn);

try {
    switch ($action) {
        case 'list':
            curriculum_require_read('subject.view');
            foreach (['academic_program_id', 'curriculum_id', 'curriculum_version_id', 'year_level', 'semester', 'placed'] as $filter) {
                if (isset($_GET[$filter]) && $_GET[$filter] !== '') {
                    curriculum_require_read('curriculum.view');
                    break;
                }
            }
            $input = $_GET;
            $input['_include_placement_context'] = user_can(current_user_id(), 'curriculum.view') && !CurriculumReadScope::restricted(current_user_id());
            $input['_include_usage'] = user_can(current_user_id(), 'curriculum.view');
            $withAssignments = ($_GET['with_assignments'] ?? '') === '1';
            if ($withAssignments) curriculum_require_read('program_assignment.view');
            $input['_assignment_filters'] = $withAssignments;
            $result = $service->list($input);
            if ($withAssignments) {
                $result['level_counts'] = $service->levelCounts();
                $map = (new ProgramSubjectAssignmentService($conn))->assignedPrograms(array_column($result['subjects'], 'id'));
                foreach ($result['subjects'] as &$row) $row['assigned_programs'] = $map[(int)$row['id']] ?? [];
                unset($row);
            }
            json_response(true, 'Subjects loaded.', $result);

        case 'program_cards':
            curriculum_require_read('subject.view');
            curriculum_require_read('program.view');
            curriculum_require_read('curriculum.view');
            json_response(true, 'Programs loaded.', $service->programCards($_GET));

        case 'program_filter_options':
            curriculum_require_read('subject.view');
            curriculum_require_read('curriculum.view');
            json_response(true, 'Programs loaded.', ['programs' => (new SubjectEquivalencyService($conn))->filterOptions()['programs']]);

        case 'context_options':
            curriculum_require_read('subject.view');
            curriculum_require_read('curriculum.view');
            json_response(true, 'Context options loaded.', (new ElectivesWorkspaceService($conn))->contextOptions($_GET));

        case 'version_placements':
            curriculum_require_read('subject.view');
            curriculum_require_read('curriculum.view');
            json_response(true, 'Version placements loaded.', $service->versionPlacements($_GET));

        case 'contexts':
            curriculum_require_read('subject.view');
            curriculum_require_read('curriculum.view');
            json_response(true, 'Placement contexts loaded.', $service->contexts($_GET));

        case 'get':
            curriculum_require_read('subject.view');
            $id = DomainValidator::positiveId($_GET['id'] ?? null, 'Subject');
            json_response(true, 'Subject loaded.', ['subject' => $service->detail($id, user_can(current_user_id(), 'curriculum.view'))]);

        case 'create':
        case 'update':
            curriculum_require_mutation($action === 'create' ? 'subject.create' : 'subject.update');
            // Placement is made only in the Curriculum Builder; the subject form never places.
            if (trim((string)($_POST['curriculum_version_id'] ?? '')) !== '') throw new DomainValidationException('Place subjects in the Curriculum Builder.');
            // Optional "Assign to program / strand": needs program_assignment.manage, checked before anything is written, and saved in the
            // same transaction as the subject (all or nothing). Assigning a pair that is already assigned does nothing.
            $programIds = [];
            if (trim((string)($_POST['program_ids'] ?? '')) !== '') {
                $programIds = json_decode((string)$_POST['program_ids'], true);
                if (!is_array($programIds) || array_values($programIds) !== $programIds) throw new DomainValidationException('Select valid programs or strands.');
                foreach ($programIds as $pid) if (!is_scalar($pid) || !ctype_digit((string)$pid) || (int)$pid < 1) throw new DomainValidationException('Select valid programs or strands.');
                if ($programIds) require_permission('program_assignment.manage', true);
            }
            // New subject from the program list: created only together with its programs / strands (at least one).
            if ($action === 'create' && ($_POST['require_programs'] ?? '') === '1' && !$programIds) throw new DomainValidationException('Choose at least one program or strand.');
            $assignments = new ProgramSubjectAssignmentService($conn);
            $assigned = 0;
            $within = $programIds ? static function (int $id) use ($assignments, $programIds, &$assigned): void { $assigned = $assignments->assignSubjectWithin($id, $programIds, curriculum_actor_id()); } : null;
            if ($action === 'create') {
                $subject = $service->create($_POST, curriculum_actor_id(), $within);
                json_response(true, $assigned ? 'Subject created and assigned.' : 'Subject created.', ['subject' => $subject, 'assigned' => $assigned], 201);
            }
            $id = DomainValidator::positiveId($_POST['id'] ?? null, 'Subject');
            $subject = $service->update($id, $_POST, $within);
            json_response(true, $assigned ? 'Subject saved and assigned.' : 'Subject updated.', ['subject' => $subject, 'assigned' => $assigned]);

        case 'archive':
            curriculum_require_mutation('subject.update');
            $id = DomainValidator::positiveId($_POST['id'] ?? null, 'Subject');
            (new ArchiveCenterService($conn))->archive('subject', $id, curriculum_actor_id());
            json_response(true, 'Subject archived.');

        default:
            json_response(false, 'Unknown action.', [], 400);
    }
} catch (Throwable $error) {
    curriculum_handle_error($error);
}
