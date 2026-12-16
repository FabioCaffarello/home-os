.DEFAULT_GOAL := help
SHELL := /bin/sh
include mk/help.mk mk/setup.mk mk/dev.mk mk/ci.mk mk/integrations.mk
