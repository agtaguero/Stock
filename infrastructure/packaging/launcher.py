"""PyInstaller entry point for both local and headless modes."""

from multiprocessing import freeze_support

from apps.server.__main__ import main

if __name__ == "__main__":
    freeze_support()
    main()
