.PHONY: setup dev demo test fixture

setup:
	python -m pip install -r backend/requirements.txt
	npm install
	npm --prefix frontend install

dev:
	npm run dev

demo:
	npm run dev:demo

test:
	python -m pytest backend/tests -q

fixture:
	python backend/scripts/build_demo_fixture.py
