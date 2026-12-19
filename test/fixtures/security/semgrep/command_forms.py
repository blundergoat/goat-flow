# Fixture: each other way to reach a shell that the packaged Python rule claims to find. Never import or run this file.
import os
import subprocess
from subprocess import check_output


def forms(folder):
    # expect-lead
    os.popen("ls " + folder)
    # expect-lead
    subprocess.getoutput("ls " + folder)
    # expect-lead
    subprocess.getstatusoutput("ls " + folder)
    # expect-lead
    subprocess.call("ls " + folder, shell=True)
    # expect-lead
    subprocess.check_call("ls " + folder, shell=True)
    # expect-lead
    check_output("ls " + folder, shell=True)
    # expect-lead
    subprocess.Popen("ls " + folder, stdout=subprocess.PIPE, shell=True)
    subprocess.Popen(["ls", "--", folder])
    subprocess.check_output("ls", shell=True)
