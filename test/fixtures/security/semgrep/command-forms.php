<?php
// Fixture: each other way to reach a shell that the packaged PHP rule claims to find. Never include or run this file.

function forms(string $folder): void
{
    // expect-lead
    exec("ls " . $folder, $output);
    // expect-lead
    passthru("ls $folder");
    // expect-lead
    popen("ls " . $folder, "r");
    exec("ls", $output);
    passthru("ls " . escapeshellarg($folder));
}
