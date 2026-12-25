"""Start Groundwork: python run.py"""
import threading
import webbrowser

import uvicorn

if __name__ == "__main__":
    threading.Timer(1.5, webbrowser.open, ["http://127.0.0.1:8765"]).start()
    uvicorn.run("groundwork.app:app", host="127.0.0.1", port=8765)
