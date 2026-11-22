<?php
// Does every file the CHED CMO 25 sample import (and the migration that precedes it) needs at container start reach the Docker image?
// Read-only, no Docker needed: it applies the .dockerignore rules (moby/patternmatcher semantics: patterns are tried in order, the last match
// wins, and a pattern that matches a parent directory also matches the files below it) to each required path and exits 1 if one is ignored or missing.
//
//   php tools/check-docker-importer-files.php [--ignore-file=PATH]     (default: ./.dockerignore)
//
// The importer's own file paths are read from its source, so the list cannot drift from the code. The Dockerfile copies the filtered build
// context with `COPY . /var/www/html/` and deletes nothing, so "in the context" means "in the image".
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$root = dirname(__DIR__);
$ignoreFile = $root . '/.dockerignore';
foreach (array_slice($argv, 1) as $arg) if (str_starts_with($arg, '--ignore-file=')) $ignoreFile = substr($arg, 14);
if (!is_file($ignoreFile)) { fwrite(STDERR, "No ignore file: $ignoreFile\n"); exit(2); }

// ---- pattern matcher (moby/patternmatcher) ----
function dm_compile(string $pattern): string
{
    $out = '';
    $n = strlen($pattern);
    for ($i = 0; $i < $n; $i++) {
        $c = $pattern[$i];
        if ($c === '*') {
            if (($pattern[$i + 1] ?? '') === '*') {
                $i++;
                while (($pattern[$i + 1] ?? '') === '*') $i++;
                if (($pattern[$i + 1] ?? '') === '/') { $i++; $out .= '(?:.*/)?'; } else $out .= '.*';
            } else $out .= '[^/]*';
        } elseif ($c === '?') $out .= '[^/]';
        elseif ($c === '[') { $j = strpos($pattern, ']', $i); if ($j === false) $out .= '\\['; else { $out .= substr($pattern, $i, $j - $i + 1); $i = $j; } }
        elseif ($c === '\\') { $i++; $out .= preg_quote($pattern[$i] ?? '', '~'); }
        else $out .= preg_quote($c, '~');
    }
    return '~^' . $out . '$~';
}
$patterns = [];
foreach (file($ignoreFile, FILE_IGNORE_NEW_LINES) as $line) {
    $line = trim($line);
    if ($line === '' || $line[0] === '#') continue;
    $exclusion = $line[0] === '!';
    if ($exclusion) $line = trim(substr($line, 1));
    $line = trim(preg_replace('~/+~', '/', $line), '/');
    if ($line === '') continue;
    $patterns[] = ['exclusion' => $exclusion, 'regex' => dm_compile($line), 'dirs' => count(explode('/', $line)), 'text' => ($exclusion ? '!' : '') . $line];
}
/** @return array{0:bool,1:string} [ignored, the last pattern that decided it] */
function dm_ignored(array $patterns, string $file): array
{
    $matched = false; $by = '(no pattern)';
    $parentDirs = explode('/', dirname($file) === '.' ? '' : dirname($file));
    foreach ($patterns as $p) {
        if ($p['exclusion'] !== $matched) continue; // an inclusion only matters once ignored; an ignore only matters once included
        $hit = preg_match($p['regex'], $file) === 1;
        if (!$hit && dirname($file) !== '.' && $p['dirs'] <= count($parentDirs)) $hit = preg_match($p['regex'], implode('/', array_slice($parentDirs, 0, $p['dirs']))) === 1;
        if ($hit) { $matched = !$p['exclusion']; $by = $p['text']; }
    }
    return [$matched, $by];
}

// ---- the files the import needs at runtime ----
$required = [];
$add = static function (string $path, string $why) use (&$required): void { $required[$path] ??= $why; };
$add('Dockerfile', 'builds the image');
$add('database/startup.php', 'runs migrations, then the importer, at container start');
$add('database/deploy.php', 'startup stage: migration status and apply');
$add('database/inspect.php', 'startup stage: schema verification');
$add('database/legacy_baseline.php', 'deploy.php baseline and checksum for migration 034');
$migration = glob($root . '/database/migrations/034_*.sql');
$add($migration ? 'database/migrations/' . basename($migration[0]) : 'database/migrations/034_cmo25_reference_import_support.sql', 'migration 034 (record_source columns)');
$importer = 'database/seeds/import_cmo25_sample.php';
$add($importer, 'the importer');
$source = is_file("$root/$importer") ? file_get_contents("$root/$importer") : '';
if (preg_match_all("~require_once __DIR__ \\. '/\\.\\./\\.\\./([^']+)'~", $source, $m)) foreach ($m[1] as $path) $add($path, 'required by the importer');
$jsonBase = null;
if (preg_match_all("~\\\$root \\. '/(docs/[^']+)'~", $source, $m)) foreach ($m[1] as $path) { $add($path, 'source data read by the importer'); if (str_ends_with($path, 'sample-map.json')) $jsonBase = $path; }
if ($jsonBase !== null && preg_match('~\$sidecar = \$jsonPath \. \'([^\']+)\'~', $source, $m)) $add($jsonBase . $m[1], 'checksum file of the source JSON');
// Files the files above load (one level: database_config, deploy and inspect)
foreach (['shared/database_config.php', 'database/deploy.php', 'database/inspect.php', 'database/startup.php'] as $file) {
    if (!is_file("$root/$file")) continue;
    if (preg_match_all("~require(?:_once)? __DIR__ ?\\. ?'/(\\.\\./)?([^']+)'~", file_get_contents("$root/$file"), $m, PREG_SET_ORDER)) {
        foreach ($m as $hit) { $path = ($hit[1] !== '' ? '' : dirname($file) . '/') . $hit[2]; $add(ltrim(str_replace('//', '/', $path), '/'), "required by $file"); }
    }
}
ksort($required);

$bad = 0;
echo str_pad('required file', 66) . str_pad('in repo', 9) . str_pad('image', 9) . "decided by\n" . str_repeat('-', 110) . "\n";
foreach ($required as $path => $why) {
    $exists = is_file("$root/$path");
    [$ignored, $by] = dm_ignored($patterns, $path);
    $ok = $exists && !$ignored;
    if (!$ok) $bad++;
    echo str_pad($path, 66) . str_pad($exists ? 'yes' : 'MISSING', 9) . str_pad($ignored ? 'IGNORED' : 'yes', 9) . $by . ($ok ? '' : '   <== ' . $why) . "\n";
}
echo "\n" . ($bad === 0 ? 'OK: every file the importer needs reaches the image.' : "FAIL: $bad required file(s) would not be in the image (see rows marked above).") . "\n";
exit($bad === 0 ? 0 : 1);
