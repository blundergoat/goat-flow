<?php
// Fixture: labelled command-injection leads for the packaged PHP rule. Never include or run this file.

function archive(string $folder): void
{
    // expect-lead: the folder name reaches a shell unquoted
    shell_exec("tar -czf backup.tgz " . $folder);
    // expect-lead: a variable command is not a fixed string
    system($folder);
}
