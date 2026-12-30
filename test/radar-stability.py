"""Offline tests for local radar headings and missing observations."""
import math
import runpy
from pathlib import Path

radar = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'server/radar-collect.py'))


def vector(degrees, speed=2):
    a = math.radians(degrees)
    return (5, 5, speed * math.sin(a), speed * math.cos(a), 50)


def local(*pairs):
    grid = radar['stability_grid'](pairs, 50, 50)
    if grid:
        assert grid['rows'][5][5] is None  # no local support
        return grid['rows'][1][1]


east, north = [vector(0)], [vector(-90)]
assert local([vector(359)], [vector(1)], east, east) == [100, 100]
assert local(east, east, north, north) == [100, 71]
assert local(east, north, [], north) == [71, None]
assert local(east, [], east, east) is None
assert local([vector(0, 0.1)], east, east, east) is None
assert local([vector(0), vector(180)], east, east, east) is None
grid = radar['stability_grid']([east, [vector(0, 3)], east, east],235,235)
assert 18 < grid['speedChange'][1][1] < 21
assert grid['speedChange'][5][5] is None
print('Radar heading and speed tests passed')
