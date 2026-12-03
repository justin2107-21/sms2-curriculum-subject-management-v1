<?php
// Container-start helper: wait (bounded) for the database to ACCEPT CONNECTIONS, nothing else.
// It runs no query, applies no migration and never relaxes a startup gate: confirmation, migration and schema checks
// stay in startup.php and still fail closed. Only a connection that cannot be opened is retried; a configuration error
// (for example a missing production setting) is not retried and exits 1 at once.
// Exit 0 = reachable; exit 1 = still unreachable after the limit (the entrypoint then stops, as it did before).
// Log lines carry the attempt number and the numeric driver code only: no host, user, password or database name.

function csms_wait_for_database(callable $probe, callable $now, callable $sleep, callable $log, int $maxSeconds = 60, int $stepSeconds = 2): bool
{
    $start = $now();
    $attempt = 0;
    while (true) {
        $attempt++;
        $code = $probe();               // null = connected, int = driver error code
        if ($code === null) {
            $log('Database reachable after attempt ' . $attempt . '.');
            return true;
        }
        $elapsed = $now() - $start;
        if ($elapsed + $stepSeconds > $maxSeconds) {
            $log('Database still unreachable after ' . $attempt . ' attempts (last driver code ' . (int)$code . '); giving up.');
            return false;
        }
        $log('Database not reachable (attempt ' . $attempt . ', driver code ' . (int)$code . '); retrying in ' . $stepSeconds . 's.');
        $sleep($stepSeconds);
    }
}

if (PHP_SAPI === 'cli' && realpath($_SERVER['SCRIPT_FILENAME'] ?? '') === __FILE__) {
    require_once __DIR__ . '/../shared/database_config.php';
    try {
        $config = csms_database_config();   // invalid/missing configuration: fail now, no waiting
    } catch (Throwable $error) {
        fwrite(STDERR, '[csms-wait] Invalid database configuration; not waiting.' . PHP_EOL);
        exit(1);
    }
    mysqli_report(MYSQLI_REPORT_OFF);
    $probe = static function () use ($config): ?int {
        $db = mysqli_init();
        $db->options(MYSQLI_OPT_CONNECT_TIMEOUT, 5);   // one attempt cannot hang for PHP's 60 s socket default
        if (@$db->real_connect($config['host'], $config['user'], $config['password'], $config['database'], $config['port'])) {
            $db->close();
            return null;
        }
        return max(1, (int)mysqli_connect_errno());
    };
    $ok = csms_wait_for_database($probe, static fn() => microtime(true), static fn(int $s) => sleep($s),
        static fn(string $line) => fwrite(STDERR, '[csms-wait] ' . $line . PHP_EOL));
    exit($ok ? 0 : 1);
}
