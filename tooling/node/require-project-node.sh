project_node_version=$(tr -d '[:space:]' < .node-version)

if [ -n "${NVM_DIR:-}" ] && [ -x "$NVM_DIR/versions/node/v$project_node_version/bin/node" ]; then
	PATH="$NVM_DIR/versions/node/v$project_node_version/bin:$PATH"
	export PATH
fi

if [ "$(node --version)" != "v$project_node_version" ]; then
	echo "Project hooks require Node.js v$project_node_version (from .node-version)." >&2
	exit 1
fi
