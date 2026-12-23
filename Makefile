.DEFAULT_GOAL := help
SHELL := /bin/sh

# Prefer the project-pinned Node when it is already installed under the active
# NVM_DIR. This is process-local and does not change the developer's shell.
PROJECT_NODE_BIN := $(shell if [ -n "$$NVM_DIR" ]; then version=$$(tr -d '[:space:]' < .node-version); candidate="$$NVM_DIR/versions/node/v$$version/bin"; if [ -x "$$candidate/node" ]; then printf '%s' "$$candidate"; fi; fi)
ifneq ($(strip $(PROJECT_NODE_BIN)),)
export PATH := $(PROJECT_NODE_BIN):$(PATH)
endif

include mk/help.mk mk/setup.mk mk/dev.mk mk/ci.mk mk/integrations.mk
