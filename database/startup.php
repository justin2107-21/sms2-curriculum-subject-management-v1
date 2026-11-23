<?php
// Explicit container-start maintenance only. No HTTP setup route.
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
if (getenv('CSMS_RUN_MIGRATIONS') !== '1') { exit(0); }
require_once __DIR__.'/../shared/database_config.php';
$stage='database confirmation';
try {
    $config=csms_database_config();
    $confirmed=getenv('CSMS_MIGRATION_CONFIRM_DATABASE');
    if (!is_string($confirmed) || $confirmed==='' || $confirmed!==$config['database']) {
        throw new RuntimeException('Database confirmation mismatch.');
    }
    $db=csms_database_connect($config);
    if ($db->query('SELECT DATABASE()')->fetch_row()[0]!==$confirmed) {
        throw new RuntimeException('Connected database confirmation mismatch.');
    }
    $db->close();
    foreach ([['deploy.php','--status'],['deploy.php','--apply','--confirm-database='.$confirmed],['inspect.php']] as $command) {
        $stage=$command[0]==='inspect.php'?'schema verification':($command[1]==='--status'?'migration status':'migration apply');
        $file=array_shift($command);
        // Array argv, no shell interpolation. Capture output: no DB names, row
        // counts, environment values or stack traces go into startup logs.
        $process=proc_open(array_merge([PHP_BINARY,__DIR__.'/'.$file],$command),
            [0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes);
        if (!is_resource($process)) { throw new RuntimeException('Maintenance process unavailable.'); }
        fclose($pipes[0]);$output=stream_get_contents($pipes[1]);fclose($pipes[1]);
        $diagnostic=stream_get_contents($pipes[2]);fclose($pipes[2]);
        if (preg_match('/Deployment migration stopped; type [A-Za-z_]+, code [0-9]+/',$diagnostic,$safeDiagnostic)) {
            fwrite(STDERR,$safeDiagnostic[0].PHP_EOL);
        }
        if (proc_close($process)!==0) { throw new RuntimeException('Maintenance process failed.'); }
        if ($stage==='migration status') {
            $status=json_decode($output,true,512,JSON_THROW_ON_ERROR);
            $pending=$status['pending']??null;
            if (!is_array($pending)) { throw new RuntimeException('Migration status response is invalid.'); }
            foreach ($pending as $name) {
                if (!is_string($name)
                    || !preg_match('/^(?:000_baseline_schema|[0-9]{3}_[a-z0-9_]+\.sql)$/D',$name)) {
                    throw new RuntimeException('Migration status contains an invalid name.');
                }
            }
            if ($pending) {
                // Filenames are safe, useful deployment diagnostics. Never log
                // the configured schema name, connection values, or SQL.
                echo 'Pending migrations: '.implode(', ',$pending).PHP_EOL;
            } else {
                echo "Startup migrations: no pending migrations.\n";
            }
        }
        if ($stage==='schema verification') {
            $report=json_decode($output,true,512,JSON_THROW_ON_ERROR);
            if (!isset($report['issues']) || $report['issues']!==[]) { throw new RuntimeException('Schema verification failed.'); }
        }
    }
    echo "Startup migrations: completed and verified.\n";
    // Optional, opt-in: load the labelled CHED CMO 25 s.2015 sample reference. Idempotent, one transaction,
    // rolled back on any failure. A failed import is NOT fatal: the application is correct without the reference,
    // so start-up logs one line and continues. Migration and schema failures above stay fatal.
    if (getenv('CSMS_IMPORT_CMO25_SAMPLE')==='1') {
        $stage='CHED CMO 25 sample import';
        $process=proc_open([PHP_BINARY,__DIR__.'/seeds/import_cmo25_sample.php','--confirm-database='.$confirmed],
            [0=>['pipe','r'],1=>['pipe','w'],2=>['pipe','w']],$pipes);
        if (!is_resource($process)) { throw new RuntimeException('Import process unavailable.'); }
        fclose($pipes[0]);$importOut=stream_get_contents($pipes[1]);fclose($pipes[1]);
        $importErr=stream_get_contents($pipes[2]);fclose($pipes[2]);
        $importCode=proc_close($process);
        // Only the importer's own fixed log lines are forwarded: no connection values, SQL or stack traces.
        foreach ([[$importOut,STDOUT],[$importErr,STDERR]] as [$text,$target]) {
            foreach (preg_split('/\R/',$text) as $line) {
                if (preg_match('/^\[cmo25-import\] [A-Za-z0-9 ,.:;=()_\-]{1,300}$/D',$line)) { fwrite($target,$line.PHP_EOL); }
            }
        }
        if ($importCode!==0) {
            // Fixed text plus the exit code only; the importer's own forwarded [cmo25-import] line above says why.
            $reason=$importCode===2?'blocked before writing anything':($importCode===1?'database error, rolled back':'importer could not run');
            fwrite(STDERR,'CHED reference import failed (exit code '.$importCode.': '.$reason.'); start-up continues without the reference. Remove CSMS_IMPORT_CMO25_SAMPLE and read the [cmo25-import] line above.'.PHP_EOL);
        }
    }
} catch (Throwable $error) {
    fwrite(STDERR,'Startup migrations failed at '.$stage.'; Apache will not start. Inspect the migration journal before retrying.'.PHP_EOL);
    exit(1);
}
