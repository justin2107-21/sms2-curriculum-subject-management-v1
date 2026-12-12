<?php
// The New curriculum dialog (with its first version), on the Curriculum Builder only; builder-workspace.js drives it.
// Editing an existing curriculum is the separate Edit details dialog (builder_workspace.php).
?>
<div class="curriculum-modal" id="builderCurriculumModal" hidden aria-hidden="true">
  <div class="modal-backdrop" data-modal-close></div>
  <section class="modal-dialog modal-dialog-medium" role="dialog" aria-modal="true" aria-labelledby="builderCurriculumTitle">
    <div class="modal-header"><div><h2 id="builderCurriculumTitle">New curriculum</h2><p class="modal-context" id="builderCurriculumContext"></p></div><button type="button" class="modal-close-button" data-modal-close aria-label="Close"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button></div>
    <form id="builderCurriculumForm" class="domain-form" novalidate>
      <div class="form-error" role="alert" hidden></div>
      <div class="form-grid">
        <label class="form-field form-field-wide" id="builderCurriculumProgramField"><span>Program / Strand <strong>*</strong></span><select name="academic_program_id" required></select></label>
        <label class="form-field"><span>Curriculum code <strong>*</strong></span><input name="curriculum_code" maxlength="80" required/></label>
        <label class="form-field"><span>Curriculum name <strong>*</strong></span><input name="curriculum_name" maxlength="255" required/></label>
        <label class="form-field form-field-wide" id="builderFirstVersionField"><span>Version name <strong>*</strong></span><input name="first_version_label" maxlength="100" value="v1"/><small>The curriculum starts with this version as a Draft.</small></label>
        <label class="form-field form-field-wide" id="builderCopyFromField"><span>Copy subjects from (optional)</span><select name="copy_from_version_id" id="builderCopyFrom"><option value="">Start with no subjects</option></select><small>Copies each subject's year, semester and Required/Optional into the new Draft. Subjects not assigned to the program are skipped. Prerequisites, outcome mappings and grade weights are not copied.</small></label>
      </div>
      <div class="modal-actions"><button type="button" class="button-muted" data-modal-close>Cancel</button><button type="submit" class="button-primary" id="builderCurriculumSubmit">Create curriculum</button></div>
    </form>
  </section>
</div>
