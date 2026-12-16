<?php
// Fixture: clean control for the packaged PHP rule. A fixed command and an escaped argument are both safe here.

function archive(string $folder): void
{
    shell_exec("uptime");
    system("tar -czf backup.tgz " . escapeshellarg($folder));
}
