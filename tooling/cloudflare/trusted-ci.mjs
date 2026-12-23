export function validateTrustedRun({
  run,
  verifyCheck,
  repository,
  expectedSha,
  currentMainSha,
}) {
  if (!/^[a-f0-9]{40}$/i.test(expectedSha ?? ""))
    throw new Error("A full release SHA is required");
  if (
    run?.repository?.full_name !== repository ||
    run?.head_repository?.full_name !== repository
  )
    throw new Error("Release CI must originate from the expected repository");
  if (
    run.head_branch !== "main" ||
    run.event !== "push" ||
    run.conclusion !== "success" ||
    run.head_sha !== expectedSha ||
    run.path !== ".github/workflows/ci.yml"
  )
    throw new Error(
      "Release requires a successful main push CI run for the exact SHA",
    );
  if (currentMainSha !== expectedSha)
    throw new Error("Release SHA is no longer the current main revision");
  if (
    verifyCheck?.name !== "verify" ||
    verifyCheck.head_sha !== expectedSha ||
    verifyCheck.conclusion !== "success"
  )
    throw new Error(
      "Required CI check verify is missing or unsuccessful for the release SHA",
    );
  return expectedSha;
}

export async function verifyTrustedCi({
  repository,
  expectedSha,
  workflowRunId,
  token,
}) {
  const headers = {
    accept: "application/vnd.github+json",
    authorization: `Bearer ${token}`,
    "x-github-api-version": "2022-11-28",
  };
  const api = async (path) => {
    const response = await fetch(
      `https://api.github.com/repos/${repository}/${path}`,
      {
        headers,
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok)
      throw new Error(
        `Trusted CI verification failed (HTTP ${response.status})`,
      );
    return response.json();
  };
  const current = await api("commits/main");
  if (current.sha !== expectedSha)
    throw new Error("Release SHA is no longer the current main revision");
  let run;
  if (workflowRunId) {
    run = await api(`actions/runs/${workflowRunId}`);
  } else {
    const runs = await api(
      `actions/workflows/ci.yml/runs?head_sha=${expectedSha}&branch=main&status=completed&per_page=100`,
    );
    run = runs.workflow_runs?.find(
      (candidate) =>
        candidate.head_sha === expectedSha &&
        candidate.head_branch === "main" &&
        candidate.event === "push" &&
        candidate.conclusion === "success",
    );
  }
  if (!run) throw new Error("No trusted successful CI run exists for this SHA");
  const jobs = await api(`actions/runs/${run.id}/jobs?per_page=100`);
  const verifyCheck = jobs.jobs?.find((job) => job.name === "verify");
  const sha = validateTrustedRun({
    run,
    verifyCheck,
    repository,
    expectedSha,
    currentMainSha: current.sha,
  });
  return { sha, runId: String(run.id) };
}

export function assertTrustedRevision(trusted, expectedSha, expectedRunId) {
  if (
    trusted?.sha !== expectedSha ||
    !/^[1-9][0-9]*$/.test(trusted?.runId ?? "") ||
    trusted.runId !== expectedRunId
  )
    throw new Error("Trusted CI run identity changed before deployment");
  return true;
}
