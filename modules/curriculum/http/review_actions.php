<?php

require_once __DIR__ . '/support.php';
require_once __DIR__ . '/../validators/DomainValidator.php';
require_once __DIR__ . '/../services/CurriculumReviewService.php';

$service = new CurriculumReviewService($conn);
/** Separation of duties: a signed-in user without the step's workflow role gets 403 with the reason, whatever permissions it holds. */
function curriculum_require_workflow_role(callable $allowed, string $message): void
{
    require_http_method(['POST']);
    require_valid_csrf_token();
    if (!$allowed(curriculum_actor_id())) json_response(false, $message, [], 403);
}
try {
    switch (curriculum_http_action()) {
        case 'history':
            curriculum_require_read('curriculum.view');
            $id = DomainValidator::positiveId($_GET['curriculum_version_id'] ?? null, 'Curriculum version');
            json_response(true, 'Review history loaded.', $service->history($id, curriculum_actor_id()));

        case 'submit':
            curriculum_require_workflow_role('CurriculumReviewService::maySubmit', CurriculumReviewService::SUBMIT_FORBIDDEN);
            curriculum_require_mutation('curriculum.review.submit');
            $id = DomainValidator::positiveId($_POST['curriculum_version_id'] ?? null, 'Curriculum version');
            $status = $service->submit($id, (string)($_POST['comment'] ?? ''), curriculum_actor_id());
            json_response(true, 'Submitted for review.', ['review_status' => $status]);

        case 'decide':
            curriculum_require_workflow_role('CurriculumReviewService::mayDecide', CurriculumReviewService::DECIDE_FORBIDDEN);
            curriculum_require_mutation('curriculum.review.decide');
            $id = DomainValidator::positiveId($_POST['curriculum_version_id'] ?? null, 'Curriculum version');
            $status = $service->decide($id, (string)($_POST['decision'] ?? ''), (string)($_POST['reason'] ?? ''), curriculum_actor_id());
            json_response(true, $status === 'approved' ? 'Version approved.' : 'Version returned.', ['review_status' => $status]);

        default:
            json_response(false, 'Unknown action.', [], 400);
    }
} catch (Throwable $error) {
    curriculum_handle_error($error);
}
