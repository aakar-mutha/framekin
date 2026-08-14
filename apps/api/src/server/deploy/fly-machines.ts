import { log, logError } from "../logging";

const FLY_MACHINES_API = "https://api.machines.dev/v1";

export const DEFAULT_FLY_WORKER_POOL_SIZE = 2;
export const FLY_WORKER_PROCESS_GROUP = "worker";

export type FlyMachine = {
  id: string;
  state: string;
  processGroup: string;
};

function flyCredentials(): { appName: string; token: string } | null {
  const appName = (
    process.env.FLY_WORKER_APP_NAME ?? process.env.FLY_APP_NAME
  )?.trim();
  const token = process.env.FLY_API_TOKEN?.trim();
  if (!appName || !token) {
    return null;
  }
  return { appName, token };
}

export function flyPoolConfigured(): boolean {
  return flyCredentials() !== null;
}

export function parseWorkerPoolSize(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") {
    return DEFAULT_FLY_WORKER_POOL_SIZE;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_FLY_WORKER_POOL_SIZE;
  }
  return parsed;
}

export function workerPoolSize(): number {
  return parseWorkerPoolSize(process.env.FLY_WORKER_POOL_SIZE);
}

export function workerProcessGroup(): string {
  const group = process.env.FLY_WORKER_PROCESS_GROUP?.trim();
  return group && group.length > 0 ? group : FLY_WORKER_PROCESS_GROUP;
}

function isRunningState(state: string): boolean {
  return state === "started" || state === "starting";
}

function isStartableState(state: string): boolean {
  return state === "stopped" || state === "suspended" || state === "created";
}

function readProcessGroup(machine: object): string {
  if (
    !("config" in machine) ||
    typeof machine.config !== "object" ||
    machine.config === null
  ) {
    return "app";
  }
  const config = machine.config as Record<string, unknown>;
  if (typeof config.metadata === "object" && config.metadata !== null) {
    const meta = config.metadata as Record<string, unknown>;
    if (
      typeof meta.fly_process_group === "string" &&
      meta.fly_process_group.length > 0
    ) {
      return meta.fly_process_group;
    }
  }
  if (typeof config.env === "object" && config.env !== null) {
    const env = config.env as Record<string, unknown>;
    if (
      typeof env.FLY_PROCESS_GROUP === "string" &&
      env.FLY_PROCESS_GROUP.length > 0
    ) {
      return env.FLY_PROCESS_GROUP;
    }
  }
  return "app";
}

/** Parse a Machines API list entry. Returns null when required fields are missing. */
export function readFlyMachine(machine: unknown): FlyMachine | null {
  if (typeof machine !== "object" || machine === null) {
    return null;
  }
  if (
    !("id" in machine) ||
    !("state" in machine) ||
    typeof machine.id !== "string" ||
    typeof machine.state !== "string"
  ) {
    return null;
  }
  return {
    id: machine.id,
    state: machine.state,
    processGroup: readProcessGroup(machine),
  };
}

async function listFlyMachines(
  appName: string,
  token: string,
): Promise<FlyMachine[]> {
  const response = await fetch(`${FLY_MACHINES_API}/apps/${appName}/machines`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!response.ok) {
    throw new Error(`fly machines list failed: ${response.status}`);
  }
  const payload: unknown = await response.json();
  if (!Array.isArray(payload)) {
    throw new Error("fly machines list returned a non-array payload");
  }
  return payload.map((machine) => {
    const parsed = readFlyMachine(machine);
    if (!parsed) {
      throw new Error("fly machines list returned an invalid machine entry");
    }
    return parsed;
  });
}

function workerMachines(machines: FlyMachine[]): FlyMachine[] {
  const group = workerProcessGroup();
  return machines.filter((machine) => machine.processGroup === group);
}

/** Start stopped worker machines so the worker pool reaches FLY_WORKER_POOL_SIZE. */
export async function ensureFlyWorkerPoolRunning(): Promise<void> {
  const credentials = flyCredentials();
  if (!credentials) {
    log("fly", "worker pool skip — FLY_APP_NAME or FLY_API_TOKEN unset");
    return;
  }

  const { appName, token } = credentials;
  const poolSize = workerPoolSize();
  const group = workerProcessGroup();
  try {
    const workers = workerMachines(await listFlyMachines(appName, token));
    const running = workers.filter((machine) => isRunningState(machine.state));
    const startable = workers.filter((machine) =>
      isStartableState(machine.state),
    );
    const need = poolSize - running.length;
    if (need <= 0) {
      return;
    }

    if (workers.length < poolSize) {
      log("fly", "worker pool undersized — scale the worker process group", {
        poolSize,
        processGroup: group,
        machineCount: workers.length,
        hint: `flyctl scale count ${group}=${poolSize} -a ${appName}`,
      });
    }

    if (startable.length === 0) {
      log("fly", "no startable worker machines", {
        poolSize,
        processGroup: group,
        running: running.length,
        states: workers.map((machine) => machine.state),
      });
      return;
    }

    const toStart = startable.slice(0, need);
    log("fly", "starting worker machines", {
      poolSize,
      processGroup: group,
      running: running.length,
      starting: toStart.length,
      machineIds: toStart.map((machine) => machine.id),
    });

    await Promise.all(
      toStart.map(async (machine) => {
        const response = await fetch(
          `${FLY_MACHINES_API}/apps/${appName}/machines/${machine.id}/start`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        if (!response.ok) {
          throw new Error(
            `fly machine start failed for ${machine.id}: ${response.status}`,
          );
        }
      }),
    );
  } catch (error) {
    logError("fly", "ensure worker pool failed", error);
  }
}

/** Stop running worker machines only — never the API process group. */
export async function stopFlyWorkerPool(): Promise<void> {
  const credentials = flyCredentials();
  if (!credentials) {
    return;
  }

  const { appName, token } = credentials;
  try {
    const workers = workerMachines(await listFlyMachines(appName, token));
    const running = workers.filter((machine) => isRunningState(machine.state));
    if (running.length === 0) {
      return;
    }

    log("fly", "stopping worker pool", {
      count: running.length,
      processGroup: workerProcessGroup(),
    });
    await Promise.all(
      running.map(async (machine) => {
        const response = await fetch(
          `${FLY_MACHINES_API}/apps/${appName}/machines/${machine.id}/stop`,
          {
            method: "POST",
            headers: { Authorization: `Bearer ${token}` },
          },
        );
        if (!response.ok) {
          throw new Error(
            `fly machine stop failed for ${machine.id}: ${response.status}`,
          );
        }
      }),
    );
  } catch (error) {
    logError("fly", "stop worker pool failed", error);
  }
}
