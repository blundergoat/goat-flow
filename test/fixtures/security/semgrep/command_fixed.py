# Fixture: clean control for the packaged Python rule. Fixed commands and argument lists are both safe here.
import os
import subprocess


def archive(folder):
    os.system("uptime")
    subprocess.run(["tar", "-czf", "backup.tgz", "--", folder], check=True)
    subprocess.run("uptime", shell=True, check=True)
