#!/usr/bin/env python3
"""Checks the phone's ML-DSA-44 signer core (signer-test) against NIST's ACVP vectors (FIPS 204).

keyGen: every ML-DSA-44 case; the key pair made from the 32-byte seed must equal ACVP's public and
        secret key (the driver compares and prints only match or mismatch).
sigVer: every ML-DSA-44 case of the external, pure interface, the one the signer verifies with, with and
        without a context; the core must accept exactly the cases ACVP marks as valid.

Usage: run-acvp.py <signer-test binary> <folder with the ACVP json-files>
"""
import json
import subprocess
import sys
from pathlib import Path

binary, files = sys.argv[1], Path(sys.argv[2])


def load(name):
    prompt = json.loads((files / name / "prompt.json").read_text())
    expected = json.loads((files / name / "expectedResults.json").read_text())
    results = {(g["tgId"], t["tcId"]): t for g in expected["testGroups"] for t in g["tests"]}
    return prompt, results


def run(command, lines):
    out = subprocess.run([binary, command], input="\n".join(lines) + "\n", capture_output=True, text=True, check=True)
    return out.stdout.split()


failures = 0

prompt, results = load("ML-DSA-keyGen-FIPS204")
lines = []
for group in prompt["testGroups"]:
    if group["parameterSet"] != "ML-DSA-44":
        continue
    for test in group["tests"]:
        want = results[(group["tgId"], test["tcId"])]
        lines.append(f"{test['seed']} {want['pk']} {want['sk']}")
got = run("keygen", lines)
match = sum(word == "match" for word in got) if len(got) == len(lines) else 0
print(f"keyGen  ML-DSA-44, seed to key pair: {match}/{len(lines)} match  [ACVP vsId {prompt['vsId']}, {prompt['revision']}]")
failures += len(lines) - match

prompt, results = load("ML-DSA-sigVer-FIPS204")
lines, expect = [], []
for group in prompt["testGroups"]:
    if group["parameterSet"] != "ML-DSA-44" or group.get("signatureInterface") != "external" or group.get("preHash") != "pure":
        continue
    for test in group["tests"]:
        context = test.get("context") or "-"
        lines.append(f"{test['pk']} {test['message'] or '-'} {test['signature']} {context}")
        expect.append(results[(group["tgId"], test["tcId"])]["testPassed"])
got = [word == "1" for word in run("verify", lines)]
agree = sum(g == e for g, e in zip(got, expect)) if len(got) == len(expect) else 0
print(
    f"sigVer  ML-DSA-44, external and pure: {agree}/{len(expect)} agree with ACVP "
    f"({sum(expect)} valid accepted, {len(expect) - sum(expect)} invalid rejected)  [ACVP vsId {prompt['vsId']}]"
)
failures += len(expect) - agree

if not lines or len(expect) == 0:
    failures += 1
print("RESULT:", "PASS" if failures == 0 else f"FAIL ({failures})")
sys.exit(1 if failures else 0)
