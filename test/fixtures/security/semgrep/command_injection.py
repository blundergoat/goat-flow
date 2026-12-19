# Fixture: labelled command-injection leads for the packaged Python rule. Never import or run this file.
import os
import subprocess


def archive(folder):
    # expect-lead: the folder name reaches a shell unquoted
    os.system("tar -czf backup.tgz " + folder)
    # expect-lead: shell=True runs the interpolated text
    subprocess.run(f"ls {folder}", shell=True, check=True)
