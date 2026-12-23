project_node_version=$(tr -d '[:space:]' < .node-version)

if [ -n "${NVM_DIR:-}" ] && [ -x "$NVM_DIR/versions/node/v$project_node_version/bin/node" ]; then
	PATH="$NVM_DIR/versions/node/v$project_node_version/bin:$PATH"
	export PATH
fi

if [ "$(node --version)" != "v$project_node_version" ]; then
	echo "Home OS requires Node.js v$project_node_version (from .node-version); found $(node --version)." >&2
	echo "Select the project runtime (for example, use your existing NVM installation) and retry." >&2
	exit 1
fi

expected_pnpm=$(node -p "require('./package.json').packageManager.split('@')[1]")
actual_pnpm=$(pnpm --version 2>/dev/null || true)
if [ "$actual_pnpm" != "$expected_pnpm" ]; then
	echo "Home OS requires pnpm $expected_pnpm (from package.json packageManager); found ${actual_pnpm:-unavailable}." >&2
	echo "Enable the repository-pinned pnpm version and retry." >&2
	exit 1
fi
