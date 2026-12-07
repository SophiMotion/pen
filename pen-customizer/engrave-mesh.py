"""Replace the original inscription on the insert cut from Pen_trial_1.stl."""

import gzip
import os
import struct
import sys
from bisect import bisect_left
from pathlib import Path

import bmesh
import bpy
from mathutils import Vector


INSERT_START = 14024
INSERT_COUNT = 2016
SURFACE = -4.9242
NORMAL = Vector((-0.026646, -0.865722, -0.499817)).normalized()
LENGTH = Vector((-1, 0, 0))
LENGTH = (LENGTH - NORMAL * LENGTH.dot(NORMAL)).normalized()
WIDTH = NORMAL.cross(LENGTH).normalized()
FONT_FILES = ('arial.ttf', 'msyh.ttc', 'msjh.ttc', 'simsun.ttc', 'simsunb.ttf', 'SimsunExtG.ttf')
FONT_STYLES = (('font', False, False), ('font_bold', True, False),
               ('font_italic', False, True), ('font_bold_italic', True, True))


def read_cmap(path):
    # Blender opens the first face of a TrueType collection.
    with path.open('rb') as font:
        header = font.read(16)
        offset = struct.unpack_from('>I', header, 12)[0] if header.startswith(b'ttcf') else 0
        font.seek(offset)
        table_count = struct.unpack_from('>H', font.read(12), 4)[0]
        for _ in range(table_count):
            tag, _, position, size = struct.unpack('>4sIII', font.read(16))
            if tag == b'cmap':
                font.seek(position)
                return font.read(size)
    return b''


def mapped_characters(path, required):
    cmap = read_cmap(path)
    if not cmap:
        return set()
    record_count = struct.unpack_from('>H', cmap, 2)[0]
    unicode_tables = {
        offset for platform, encoding, offset in
        struct.iter_unpack('>HHI', cmap[4:4 + record_count * 8])
        if platform == 0 or (platform == 3 and encoding in (1, 10))
    }
    mapped = set()
    for offset in unicode_tables:
        table = memoryview(cmap)[offset:]
        fmt = struct.unpack_from('>H', table)[0]
        if fmt == 12:
            group_count = struct.unpack_from('>I', table, 12)[0]
            for start, end, first_glyph in struct.iter_unpack('>III', table[16:16 + group_count * 12]):
                mapped.update(char for char in required if start <= char <= end and first_glyph + char - start)
        elif fmt == 4:
            count = struct.unpack_from('>H', table, 6)[0] // 2
            ends = struct.unpack_from(f'>{count}H', table, 14)
            starts_offset = 16 + 2 * count
            deltas_offset = starts_offset + 2 * count
            ranges_offset = deltas_offset + 2 * count
            for char in required - mapped:
                index = bisect_left(ends, char)
                if index >= count:
                    continue
                start = struct.unpack_from('>H', table, starts_offset + 2 * index)[0]
                if char < start:
                    continue
                delta = struct.unpack_from('>H', table, deltas_offset + 2 * index)[0]
                place = ranges_offset + 2 * index
                distance = struct.unpack_from('>H', table, place)[0]
                glyph = struct.unpack_from('>H', table, place + distance + 2 * (char - start))[0] if distance else char
                if glyph and (glyph + delta) % 65536:
                    mapped.add(char)
    return mapped


def assign_fonts(shape, text):
    required = {ord(char) for char in text if not char.isspace()}
    fonts_folder = Path(os.environ.get('WINDIR', 'C:/Windows')) / 'Fonts'
    coverage = []
    for filename in FONT_FILES:
        path = fonts_folder / filename
        if not path.is_file():
            continue
        mapped = mapped_characters(path, required)
        if required <= mapped:
            shape.font = bpy.data.fonts.load(str(path))
            return
        if mapped:
            coverage.append((path, mapped))

    available = set().union(*(mapped for _, mapped in coverage))
    if required - available:
        missing = ', '.join(f'U+{code:04X}' for code in sorted(required - available))
        raise ValueError(f'No installed engraving font supports {missing}.')

    remaining = required.copy()
    for attribute, bold, italic in FONT_STYLES:
        path, mapped = max(coverage, key=lambda item: len(item[1] & remaining))
        setattr(shape, attribute, bpy.data.fonts.load(str(path)))
        for char, style in zip(text, shape.body_format):
            if ord(char) in remaining & mapped:
                style.use_bold = bold
                style.use_italic = italic
        remaining.difference_update(mapped)
        if not remaining:
            return
    raise ValueError('The inscription uses more fonts than the engraver can combine.')


def read_insert(template):
    opener = gzip.open if template.suffix == '.gz' else open
    with opener(template, 'rb') as source:
        source.seek(84 + INSERT_START * 50)
        data = source.read(INSERT_COUNT * 50)

    points = []
    faces = []
    indices = {}
    for _, _, _, *coordinates, _ in struct.iter_unpack('<12fH', data):
        face = []
        for i in range(0, 9, 3):
            point = Vector(coordinates[i:i + 3])
            key = tuple(round(value, 4) for value in point)
            if key not in indices:
                indices[key] = len(points)
                points.append((point.dot(LENGTH), point.dot(WIDTH), point.dot(NORMAL)))
            face.append(indices[key])
        if len(set(face)) == 3:
            faces.append(face)
    center_x = (min(p[0] for p in points) + max(p[0] for p in points)) / 2
    center_y = (min(p[1] for p in points) + max(p[1] for p in points)) / 2
    mesh = bpy.data.meshes.new('Engraved insert')
    mesh.from_pydata([(x - center_x, y - center_y, z - SURFACE) for x, y, z in points], [], faces)
    return mesh, center_x, center_y


def prepare_blank(mesh):
    editable = bmesh.new()
    editable.from_mesh(mesh)
    engraved_surface = [
        face for face in editable.faces
        if all(abs(v.co.z) < 0.004 for v in face.verts)
        or all(abs(v.co.x) < 8 and abs(v.co.y) < 1.5 and v.co.z > -0.55 for v in face.verts)
    ]
    bmesh.ops.delete(editable, geom=engraved_surface, context='FACES')
    boundary = [edge for edge in editable.edges if edge.is_boundary]
    if not boundary or any(abs(v.co.z) > 0.004 for edge in boundary for v in edge.verts):
        raise ValueError('Could not isolate the old engraving from the insert.')
    for vertex in {v for edge in boundary for v in edge.verts}:
        vertex.co.z = 0
    filled = bmesh.ops.holes_fill(editable, edges=boundary, sides=0)['faces']
    if len(filled) != 1 or any(not edge.is_manifold for edge in editable.edges):
        raise ValueError('Could not rebuild the flat engraving face.')
    bmesh.ops.recalc_face_normals(editable, faces=list(editable.faces))
    editable.to_mesh(mesh)
    editable.free()


def make_cutter(text):
    shape = bpy.data.curves.new('Inscription', 'FONT')
    shape.body = text
    assign_fonts(shape, text)
    # Match the roughly 2 mm cap height of the original inscription.
    shape.size = 3.8
    shape.resolution_u = 12
    shape.fill_mode = 'BOTH'
    shape.extrude = 0.35
    cutter = bpy.data.objects.new('Inscription cutter', shape)
    bpy.context.collection.objects.link(cutter)
    bpy.ops.object.select_all(action='DESELECT')
    cutter.select_set(True)
    bpy.context.view_layer.objects.active = cutter
    bpy.ops.object.convert(target='MESH')
    cutter = bpy.context.object
    positions = [v.co for v in cutter.data.vertices]
    if not positions:
        raise ValueError('The inscription must contain visible characters.')
    bounds = [(min(p[axis] for p in positions), max(p[axis] for p in positions)) for axis in (0, 1)]
    center_x, center_y = ((lo + hi) / 2 for lo, hi in bounds)
    width, height = (hi - lo for lo, hi in bounds)
    if not width or not height:
        raise ValueError('The inscription must contain visible characters.')
    scale = min(1, 25 / width, 3.4 / height)
    editable = bmesh.new()
    editable.from_mesh(cutter.data)
    for vertex in editable.verts:
        vertex.co.x = (vertex.co.x - center_x) * scale
        vertex.co.y = (vertex.co.y - center_y) * scale
        vertex.co.z -= 0.15
    bmesh.ops.remove_doubles(editable, verts=list(editable.verts), dist=0.00001)
    bmesh.ops.recalc_face_normals(editable, faces=list(editable.faces))
    if any(not edge.is_manifold for edge in editable.edges):
        raise ValueError('The font could not form a solid engraving for this text.')
    editable.to_mesh(cutter.data)
    editable.free()
    return cutter


def engrave(mesh, text):
    insert = bpy.data.objects.new('Pen insert', mesh)
    bpy.context.collection.objects.link(insert)
    cutter = make_cutter(text)
    bpy.ops.object.select_all(action='DESELECT')
    insert.select_set(True)
    bpy.context.view_layer.objects.active = insert
    boolean = insert.modifiers.new('Engrave', 'BOOLEAN')
    boolean.operation = 'DIFFERENCE'
    boolean.solver = 'MANIFOLD'
    boolean.object = cutter
    bpy.ops.object.modifier_apply(modifier=boolean.name)
    editable = bmesh.new()
    editable.from_mesh(insert.data)
    if not editable.faces or any(not edge.is_manifold for edge in editable.edges):
        raise ValueError('The new engraving did not produce a closed solid.')
    volume = editable.calc_volume(signed=True)
    editable.free()
    return insert.data, volume


def write_insert(mesh, target, center_x, center_y):
    mesh.calc_loop_triangles()
    with target.open('wb') as output:
        output.write(bytes(80))
        output.write(struct.pack('<I', len(mesh.loop_triangles)))
        for triangle in mesh.loop_triangles:
            points = [
                LENGTH * (mesh.vertices[i].co.x + center_x)
                + WIDTH * (mesh.vertices[i].co.y + center_y)
                + NORMAL * (mesh.vertices[i].co.z + SURFACE)
                for i in triangle.vertices
            ]
            normal = (points[1] - points[0]).cross(points[2] - points[0]).normalized()
            output.write(struct.pack('<12fH', *normal, *points[0], *points[1], *points[2], 0))


def main():
    template, target, text = sys.argv[sys.argv.index('--') + 1:]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh, center_x, center_y = read_insert(Path(template))
    prepare_blank(mesh)
    if text:
        editable = bmesh.new()
        editable.from_mesh(mesh)
        blank_volume = editable.calc_volume(signed=True)
        editable.free()
        mesh, cut_volume = engrave(mesh, text)
        if not 0.02 < blank_volume - cut_volume < 60:
            raise ValueError('The new text did not cut into the engraving face as expected.')
    write_insert(mesh, Path(target), center_x, center_y)


if __name__ == '__main__':
    try:
        main()
    except ValueError as error:
        print('PEN_ERROR:' + str(error), flush=True)
        raise
