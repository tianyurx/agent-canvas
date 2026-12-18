# Did the tests run on this commit?

[简体中文](README.zh-CN.md) · Desktop 0.43.2

Checkout lead is waiting for Test payment form. The test passed, but it ran on a different commit. The **SHA mismatch** label on the arrow is the reason to ask for another run.

![A passing test with the wrong SHA on the wait arrow. Sample tasks and report.](report-en.png)

## Check a wait link

1. Open a task or workspace. Select **Wait** on a visible arrow, or open **Collaboration timeline → Past wait request**. A recorded request alone cannot tell you whether someone is still blocked.
2. Choose **Require a test report** for that wait. The arrow now says **Missing report**. Click the status with the arrow to open the task you are waiting for. Click **Wait** to return to the evidence.
3. Enter the full commit ID being reviewed and choose a local JUnit XML file up to 1 MiB. Copy the expected ID from the review, independently of the report.
4. Check the declared revision, test totals and original CI run. **Review results** leaves the decision with you. **Remove check** discards the requirement. It is also cleared when this window closes.

Use a 40- or 64-digit hexadecimal Git ID. Each test must have a property named `GIT_COMMIT`, `GITHUB_SHA` or `CI_COMMIT_SHA`, or inherit it from an enclosing suite. For example, this synthetic file declares a single passing test.

```xml
<testsuite name="Checkout" tests="1">
  <properties>
    <property name="GIT_COMMIT" value="bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"/>
  </properties>
  <testcase name="Submit payment"/>
</testsuite>
```

A missing or malformed revision, mixed IDs, a mismatch, a file older than the wait, or any failed, skipped or errored test prevents a clean match. These are local checks of declared IDs and file modification time. Canvas cannot authenticate the CI job or infer the reviewed commit. It never releases a wait or approves a change automatically.

## Keep the default when a rule changes

In the Mac Conductor handoff composer, select another chat and expand **Rule change**. The tools can be identical on both sides. Enter the earlier and current references and keep these two checks separate.

| Field | Example |
| --- | --- |
| Old rule evidence | `https://example.test/acme/rules/blob/<full commit ID>/export.md#L10-L14` |
| New rule evidence | `https://example.test/acme/rules/blob/<full commit ID>/export.md#L10-L18` |
| Default unchanged | With no format flag, expect CSV. |
| New exception | With an explicit TSV request, expect TSV. |

Paste each reference as a link that contains the full commit ID, with a line range if you have one. The brief adds a status line under each reference. A reference that names a full 40- or 64-character commit ID reads **supplied, not verified** and shows the short ID and the lines. A branch link, a tag, a short hash or a revision number reads **supplied, unresolved**, because it is not fixed to one revision. You can still send it that way.

Choose **Add rule change to brief** and read the outgoing text. Missing entries and unresolved references are marked for human review. If you change the fields after adding them, update the brief. Check the destination again if you switch chats. Canvas does not open the links, check that the commit or the lines exist, or decide which rule applies. A status line describes only the text you pasted.

## If Conductor is busy

On Mac, Canvas reads the schema and workspace/session rows in a single read transaction. A failed read can leave the last complete list visible with a **Stale** label for the same database and history scope. Refresh successfully before sending or handing off. A successful empty read clears the old list.

[User guide](../USER_GUIDE.md) · [Privacy](../PRIVACY.md)
