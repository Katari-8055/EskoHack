.PHONY: setup dev demo test fixture docker docker-down

setup:
	python -m pip install -r backend/requirements.txt
	npm --prefix frontend install

dev:
	npm run dev

demo:
	npm run dev:demo

test:
	npm test

fixture:
	python backend/scripts/build_demo_fixture.py

docker:
	docker compose up --build

docker-down:
	docker compose down
