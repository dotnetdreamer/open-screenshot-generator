# An original otter mascot and the props of the GLP-1 tracker template, modelled in code
# and rendered with Cycles. The fur is real particle hair.
#
#   blender -b -noaudio --factory-startup -P otter.py -- <scene> [key=value ...] --out <file.png>
#
# Scenes: head, icon, wink, pen, thumbs, drink, peninjector, vial.
# Options: res=<pixels on the long side>, samples=<n>, preview=1 (fewer hairs, quick look),
# keep=1 (also saves the .blend beside the picture). The render goes to a clear background,
# is trimmed with the repo's sharp and saved as a lossless PNG. The script then prints where
# the scene's key points landed, as fractions of the trimmed picture.
#
# The face, in every scene: eyex=, eyey=, eyez= place the eyes, cheekx= and cheekw= the cheeks.
# Per scene, all optional:
#   wink     hpitch= hroll= (head), gx= gz= (where the open eye looks), lens= cz= (camera)
#   pen      byaw= (body), hroll= hyaw= (head), gx= gz= (glance), wx= ex= (the paw holding the
#            pen and its elbow, across the body), rp= ps= tspan= (pen radius, paw size, thumb)
#   thumbs   byaw= broll= (body; broll=-34 leans it in from the left), hroll= hyaw= (head),
#            ex= ez= (elbow), fx= fz= (forearm), uz= vx= (the paw's turn), ps= (paw size)
#   drink    bl= br= (bottle length and radius), dx= dy= dz= (its direction), tl= tr= (where
#            each paw grips, as a share of the length from the base), my= mz= (mouth),
#            hpitch= hroll= hyaw= byaw=, cx= cz= (camera)
#   vial     lean= elev=, flip= stripe= (cap and stripe colours), words= (three lines, split by |)
#
# The otter is built from metaballs (one family for the furry body, so the head, neck,
# torso and arms blend), turned into a mesh, coloured by region (cream face mask, blaze,
# throat and chest; chestnut elsewhere; dark forearms, darker brows, a lighter tuft on the
# crown) and covered with five hair systems, one per region.
# Paws are separate smooth meshes with a thumb and four fingers each.

import bpy, bmesh, math, sys, os, json, subprocess, time
import numpy as np
from mathutils import Vector, Matrix, Euler, Quaternion
from mathutils.bvhtree import BVHTree
from bpy_extras.object_utils import world_to_camera_view

T0 = time.time()
HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.normpath(os.path.join(HERE, '..', '..', '..', '..', '..'))

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
SCENE = argv[0] if argv and '=' not in argv[0] and not argv[0].startswith('--') else 'head'
OPT, OUT = {}, None
_i = 0
while _i < len(argv):
    if argv[_i] == '--out':
        OUT = argv[_i + 1]
        _i += 2
        continue
    if '=' in argv[_i]:
        _k, _v = argv[_i].split('=', 1)
        OPT[_k] = _v
    _i += 1


def opt(key, default):
    if key not in OPT:
        return default
    v = OPT[key]
    if isinstance(default, bool):
        return v not in ('0', 'false', 'no')
    if isinstance(default, int):
        return int(float(v))
    if isinstance(default, float):
        return float(v)
    return v


PREVIEW = opt('preview', False)


def lin(hexstr):
    """sRGB hex to linear RGB."""
    h = hexstr.lstrip('#')
    out = []
    for j in (0, 2, 4):
        c = int(h[j:j + 2], 16) / 255
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(out)


def ss(e0, e1, x):
    """Smoothstep from e0 to e1 (either order), on numpy arrays."""
    t = np.clip((x - e0) / (e1 - e0), 0.0, 1.0)
    return t * t * (3 - 2 * t)


bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
root = scene.collection

# ---------------------------------------------------------------- materials


def set_in(node, name, value):
    sock = node.inputs.get(name)
    if sock is not None:
        sock.default_value = value


def new_mat(name):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    return m, m.node_tree


def principled(name, color, rough=0.5, **extra):
    m, nt = new_mat(name)
    b = nt.nodes.get('Principled BSDF')
    set_in(b, 'Base Color', (*color, 1.0))
    set_in(b, 'Roughness', rough)
    for k, v in extra.items():
        set_in(b, k.replace('_', ' '), v)
    return m


def fur_mat(name, color, rough=0.42, coat=0.08, root=0.55, tip=1.06, rnd=0.1):
    """Principled hair coloured directly, darker at the root and lighter at the tip."""
    m, nt = new_mat(name)
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    hb = nt.nodes.new('ShaderNodeBsdfHairPrincipled')
    hb.parametrization = 'COLOR'
    info = nt.nodes.new('ShaderNodeHairInfo')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.0, (*[c * root for c in color], 1)
    els[1].position, els[1].color = 1.0, (*[min(1.0, c * tip) for c in color], 1)
    nt.links.new(info.outputs['Intercept'], ramp.inputs['Fac'])
    nt.links.new(ramp.outputs['Color'], hb.inputs['Color'])
    set_in(hb, 'Roughness', rough)
    set_in(hb, 'Radial Roughness', 0.65)
    set_in(hb, 'Coat', coat)
    set_in(hb, 'Random Color', rnd)
    set_in(hb, 'Random Roughness', 0.15)
    nt.links.new(hb.outputs[0], out.inputs['Surface'])
    return m


def attr_mat(name, layer='Col', rough=0.85, sheen=0.0):
    """Principled whose colour comes from a colour attribute of the mesh."""
    m, nt = new_mat(name)
    b = nt.nodes.get('Principled BSDF')
    a = nt.nodes.new('ShaderNodeAttribute')
    a.attribute_name = layer
    nt.links.new(a.outputs['Color'], b.inputs['Base Color'])
    set_in(b, 'Roughness', rough)
    set_in(b, 'Sheen Weight', sheen)
    return m


def eye_mat(name, iris_out='#140a05', iris_in='#3b2212', sclera='#ece5dc', iris_deg=50, pupil_deg=26):
    """Iris, pupil and white from the angle to the eye's own -Y axis, under a wet coat."""
    m, nt = new_mat(name)
    b = nt.nodes.get('Principled BSDF')
    tc = nt.nodes.new('ShaderNodeTexCoord')
    nrm = nt.nodes.new('ShaderNodeVectorMath')
    nrm.operation = 'NORMALIZE'
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    neg = nt.nodes.new('ShaderNodeMath')
    neg.operation = 'MULTIPLY'
    neg.inputs[1].default_value = -1.0
    noise = nt.nodes.new('ShaderNodeTexNoise')
    noise.inputs['Scale'].default_value = 40.0
    addn = nt.nodes.new('ShaderNodeMath')
    addn.operation = 'MULTIPLY_ADD'
    addn.inputs[1].default_value = 0.012
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    nt.links.new(tc.outputs['Object'], nrm.inputs[0])
    nt.links.new(nrm.outputs['Vector'], sep.inputs[0])
    nt.links.new(sep.outputs['Y'], neg.inputs[0])
    nt.links.new(noise.outputs['Fac'], addn.inputs[0])
    nt.links.new(neg.outputs[0], addn.inputs[2])
    nt.links.new(addn.outputs[0], ramp.inputs['Fac'])
    ci = math.cos(math.radians(iris_deg))
    cp = math.cos(math.radians(pupil_deg))
    stops = [(ci - 0.03, sclera), (ci, '#160c06'), (ci + 0.04, iris_out), ((ci + cp) / 2 + 0.02, iris_in),
             (cp - 0.012, '#2a170c'), (cp, '#040302')]
    els = ramp.color_ramp.elements
    els[0].position, els[0].color = 0.0, (*lin(sclera), 1)
    els[1].position, els[1].color = 1.0, (*lin('#040302'), 1)
    for pos, col in stops:
        e = els.new(pos)
        e.color = (*lin(col), 1)
    nt.links.new(ramp.outputs['Color'], b.inputs['Base Color'])
    set_in(b, 'Roughness', 0.06)
    set_in(b, 'Coat Weight', 0.35)
    set_in(b, 'Coat Roughness', 0.01)
    set_in(b, 'Specular IOR Level', 0.35)
    return m


# ---------------------------------------------------------------- geometry helpers

THR = 0.6


def kfac(stiff):
    """How far out a metaball element's surface lies, as a share of its radius."""
    return math.sqrt(1.0 - (THR / stiff) ** (1.0 / 3.0))


class Blob:
    """One metaball family. Sizes are the visible semi axes of each element alone."""

    def __init__(self, name, res):
        self.mb = bpy.data.metaballs.new(name)
        self.mb.resolution = res
        self.mb.render_resolution = res
        self.mb.threshold = THR
        self.ob = bpy.data.objects.new(name, self.mb)
        root.objects.link(self.ob)

    def ell(self, c, semi, q=None, stiff=2.0, neg=False):
        k = kfac(stiff)
        m = max(semi)
        e = self.mb.elements.new(type='ELLIPSOID')
        e.co = Vector(c)
        e.radius = m / k
        e.size_x, e.size_y, e.size_z = semi[0] / m, semi[1] / m, semi[2] / m
        if q is not None:
            e.rotation = q
        e.stiffness = stiff
        e.use_negative = neg
        return e

    def cap(self, a, b, r, stiff=2.0):
        a, b = Vector(a), Vector(b)
        d = b - a
        e = self.mb.elements.new(type='CAPSULE')
        e.co = (a + b) / 2
        e.radius = r / kfac(stiff)
        e.size_x = max(d.length / 2, 0.001)
        e.rotation = Vector((1, 0, 0)).rotation_difference(d.normalized())
        e.stiffness = stiff
        return e

    def mesh(self, name):
        dg = bpy.context.evaluated_depsgraph_get()
        dg.update()
        me = bpy.data.meshes.new_from_object(self.ob.evaluated_get(dg))
        ob = bpy.data.objects.new(name, me)
        root.objects.link(ob)
        bpy.data.objects.remove(self.ob)
        return ob


def apply_mod(ob, mod):
    with bpy.context.temp_override(object=ob, active_object=ob, selected_objects=[ob],
                                   selected_editable_objects=[ob]):
        bpy.ops.object.modifier_apply(modifier=mod.name)


def smooth(ob, factor=0.5, reps=5):
    mod = ob.modifiers.new('smooth', 'SMOOTH')
    mod.factor = factor
    mod.iterations = reps
    apply_mod(ob, mod)


def remesh(ob, voxel):
    mod = ob.modifiers.new('remesh', 'REMESH')
    mod.mode = 'VOXEL'
    mod.voxel_size = voxel
    apply_mod(ob, mod)


def subsurf(ob, levels=1):
    mod = ob.modifiers.new('subsurf', 'SUBSURF')
    mod.levels = levels
    mod.render_levels = levels
    return mod


def link_mesh(name, bm, mat=None, smooth_shade=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    ob = bpy.data.objects.new(name, me)
    root.objects.link(ob)
    if smooth_shade:
        me.shade_smooth()
    if mat is not None:
        me.materials.append(mat)
    return ob


def verts_np(ob):
    me = ob.data
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    mw = np.array(ob.matrix_world)
    return co @ mw[:3, :3].T + mw[:3, 3]


def to_local(points, M):
    Mi = np.array(M.inverted())
    return points @ Mi[:3, :3].T + Mi[:3, 3]


def set_group(ob, name, w):
    vg = ob.vertex_groups.get(name) or ob.vertex_groups.new(name=name)
    levels = np.round(np.clip(w, 0, 1) * 50).astype(int)
    for lv in np.unique(levels):
        if lv == 0:
            continue
        vg.add(np.nonzero(levels == lv)[0].tolist(), lv / 50.0, 'REPLACE')


def weighted_area(ob, w):
    """Surface area of a mesh weighted by a per-vertex weight."""
    me = ob.data
    area = np.empty(len(me.polygons))
    me.polygons.foreach_get('area', area)
    starts = np.empty(len(me.polygons), dtype=np.int64)
    me.polygons.foreach_get('loop_start', starts)
    lv = np.empty(len(me.loops), dtype=np.int64)
    me.loops.foreach_get('vertex_index', lv)
    mean = np.add.reduceat(w[lv], starts) / np.diff(np.append(starts, len(lv)))
    return float((area * mean).sum())


def seg_dist(p, a, b):
    """Distance from points p (n x 3) to segment a-b, and the position along it (0..1)."""
    a, b = np.asarray(a), np.asarray(b)
    ab = b - a
    t = np.clip(((p - a) @ ab) / max(ab @ ab, 1e-9), 0, 1)
    return np.linalg.norm(p - (a + t[:, None] * ab), axis=1), t


def text_mesh(name, body, size, mat, bold=True):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.size = size
    cu.align_x = 'CENTER'
    cu.align_y = 'CENTER'
    cu.extrude = size * 0.015
    for path in (('C:/Windows/Fonts/segoeuib.ttf' if bold else 'C:/Windows/Fonts/segoeui.ttf'),
                 '/System/Library/Fonts/Supplemental/Arial Bold.ttf'):
        if os.path.exists(path):
            cu.font = bpy.data.fonts.load(path, check_existing=True)
            break
    tmp = bpy.data.objects.new(name + 'Tmp', cu)
    root.objects.link(tmp)
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    bpy.data.objects.remove(tmp)
    ob = bpy.data.objects.new(name, me)
    root.objects.link(ob)
    me.materials.append(mat)
    return ob


def wrap_text(ob, radius, z_at, angle_at=0.0, along_axis=True):
    """Bends a flat text mesh onto a cylinder of the given radius around local Z.
    The text reads along the axis when along_axis, else around it. angle_at is where its
    middle sits, measured from -Y towards +X."""
    me = ob.data
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    tx, ty, tz = co[:, 0], co[:, 1], co[:, 2]
    if along_axis:
        axial, around = tx, -ty
    else:
        axial, around = ty, tx
    ang = angle_at + around / radius
    rr = radius + 0.0006 + tz
    out = np.stack([rr * np.sin(ang), -rr * np.cos(ang), z_at + axial], axis=1)
    me.vertices.foreach_set('co', out.ravel())
    me.update()


def lathe(name, prof, segs=72, mat=None):
    bm = bmesh.new()
    vs = [bm.verts.new((r, 0, z)) for r, z in prof]
    es = [bm.edges.new((vs[i], vs[i + 1])) for i in range(len(vs) - 1)]
    bmesh.ops.spin(bm, geom=vs + es, cent=(0, 0, 0), axis=(0, 0, 1), angle=2 * math.pi, steps=segs,
                   use_merge=True)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return link_mesh(name, bm, mat)


def cyl_patch(name, r, half_angle, z0, z1, mat, segs=24):
    """A curved panel on a cylinder round local Z, centred on -Y (a window or a label)."""
    bm = bmesh.new()
    rows = []
    for zi in (z0, z1):
        row = []
        for k in range(segs + 1):
            a = -half_angle + 2 * half_angle * k / segs
            row.append(bm.verts.new((r * math.sin(a), -r * math.cos(a), zi)))
        rows.append(row)
    for k in range(segs):
        bm.faces.new((rows[0][k], rows[0][k + 1], rows[1][k + 1], rows[1][k]))  # winding faces out
    return link_mesh(name, bm, mat)


def capsule_bm(bm, a, b, ra, rb=None, segs=20):
    rb = ra if rb is None else rb
    a, b = Vector(a), Vector(b)
    d = b - a
    if d.length > 1e-6:
        q = Vector((0, 0, 1)).rotation_difference(d.normalized())
        M = Matrix.Translation((a + b) / 2) @ q.to_matrix().to_4x4()
        bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=ra, radius2=rb, depth=d.length, matrix=M)
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=segs // 2, radius=ra, matrix=Matrix.Translation(a))
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=segs // 2, radius=rb, matrix=Matrix.Translation(b))


def ellipsoid_bm(bm, c, axes, segs=28):
    """axes: three vectors, each a semi axis (direction times length)."""
    M = Matrix.Translation(Vector(c)) @ Matrix((axes[0], axes[1], axes[2])).transposed().to_4x4()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=segs // 2, radius=1.0, matrix=M)


def place(ob, M):
    ob.matrix_world = M @ ob.matrix_world


# ---------------------------------------------------------------- palette

C = {
    'brown': lin('#592c16'),      # warm chestnut
    'brown_skin': lin('#3d2112'),
    'cream': lin('#c9a074'),
    'cream_skin': lin('#b8946d'),
    'dark': lin('#3d2216'),
    'brow': lin('#522914'),
    'tuft': lin('#8d5c38'),
    'liner': lin('#24130b'),
    'nose': lin('#2f1d1a'),
    'mouth': lin('#2a150d'),
    'paw': lin('#3a2117'),
}
for _k in list(C):
    if 'col_' + _k in OPT:
        C[_k] = lin(OPT['col_' + _k])

# ---------------------------------------------------------------- the otter

NECK_PIVOT = Vector((0, 0.03, 2.30))
HEAD_CENTER = Vector((0, -0.02, 2.66))
EYE_R = 0.100
HEAD_SCALE = 1.15


def rotm(pitch=0.0, roll=0.0, yaw=0.0):
    """Pitch about X (nose down when positive, up when negative), roll about Y (the top
    tips to our left when positive and to our right when negative, as seen from the front),
    yaw about Z (turns to our right when positive)."""
    return (Matrix.Rotation(math.radians(yaw), 4, 'Z') @ Matrix.Rotation(math.radians(-roll), 4, 'Y')
            @ Matrix.Rotation(math.radians(pitch), 4, 'X'))


class Otter:
    def __init__(self, pose):
        self.pose = pose
        bp = pose.get('body', {})
        self.BM = (Matrix.Translation(Vector(bp.get('pos', (0, 0, 0))))
                   @ rotm(bp.get('pitch', 0), bp.get('roll', 0), bp.get('yaw', 0)))
        hp = pose.get('head', {})
        # the head is drawn a size larger than the body parts, about its own centre
        self.HS = pose.get('head_scale', HEAD_SCALE)
        self.HM = (self.BM @ Matrix.Translation(NECK_PIVOT) @ rotm(hp.get('pitch', 0), hp.get('roll', 0), hp.get('yaw', 0))
                   @ Matrix.Translation(HEAD_CENTER - NECK_PIVOT) @ Matrix.Scale(self.HS, 4))
        self.hq = self.HM.to_3x3().normalized().to_quaternion()
        self.parts = []
        self.points = {}

    # head-local and body-local to world
    def H(self, p):
        return self.HM @ Vector(p)

    def B(self, p):
        return self.BM @ Vector(p)

    def build(self):
        """Head, body and arms are three metaball families, so each keeps its own outline:
        a chin over the neck, arms in front of the body."""
        pose = self.pose
        res = pose.get('res', 0.016)
        HS = self.HS
        hblob = Blob('OtterHead', res)
        bblob = Blob('OtterBody', res)
        hq = self.hq
        bq = self.BM.to_quaternion()
        ex = pose.get('expr', {})
        eyes = ex.get('eyes', {'R': 'open', 'L': 'open'})
        brow = ex.get('brow', {})
        cheek = ex.get('cheek', {})
        lid = ex.get('lid', {})

        def hell(c, semi, rot=None, **kw):
            q = hq if rot is None else hq @ rot
            hblob.ell(self.H(c), [v * HS for v in semi], q, **kw)

        def bell(c, semi, rot=None, **kw):
            q = bq if rot is None else bq @ rot
            bblob.ell(self.B(c), semi, q, **kw)

        # head: a round cranium, the back of the skull, muzzle, nose bridge and chin
        hell((0, 0.05, 0.08), (0.47, 0.42, 0.37))
        hell((0, 0.21, -0.01), (0.40, 0.30, 0.35))
        hell((0, -0.30, -0.13), (0.30, 0.20, 0.155))
        hell((0, -0.36, 0.02), (0.12, 0.12, 0.09))
        hell((0, -0.27, -0.27), (0.17, 0.12, 0.08))
        self.eye_c = {}
        # The eyes sit wide and high, half the head's width apart, with the cheeks drawn in
        # below them. eyex=, eyey=, eyez=, cheekx= and cheekw= change that face (the brows
        # follow the eyes); wider eyes sit deeper, as the skull curves back toward the sides.
        ex_, ey_, ez_ = opt('eyex', 0.27), opt('eyey', -0.32), opt('eyez', 0.12)
        for side, s in (('R', -1), ('L', 1)):
            cu = cheek.get(side, 0.0)
            hell((opt('cheekx', 0.265) * s, -0.12, -0.14 + cu), (opt('cheekw', 0.215), 0.24, 0.20))
            hell((0.13 * s, -0.43, -0.13 + cu * 0.4), (0.142, 0.12, 0.11))
            bz, broll = brow.get(side, (0.0, 0.0))
            hell(((ex_ - 0.005) * s, -0.285, 0.205 + (ez_ - 0.075) + bz), (0.12, 0.055, 0.04),
                 Euler((0, math.radians(-broll * s), 0)).to_quaternion())
            hell((0.46 * s, 0.07, 0.19), (0.058, 0.088, 0.085),
                 Euler((0, 0, math.radians(-38 * s))).to_quaternion())
            ec = (ex_ * s, ey_, ez_)
            self.eye_c[side] = ec
            if eyes.get(side, 'open') == 'open':
                hell(ec, (0.094, 0.094, 0.094), neg=True, stiff=2.0)
                drop = lid.get(side, 0.0)
                if drop > 0:
                    hell((ec[0], ec[1] - 0.04, ec[2] + 0.075 - drop), (0.10, 0.07, 0.045))
            else:
                hell((ec[0], ec[1] + 0.01, ec[2] - 0.01), (0.09, 0.06, 0.07))

        # neck (narrower than the head) and torso, with shoulders wider than the neck
        torso = pose.get('torso', 'full')
        bell((0, 0.05, 2.25), (0.27, 0.26, 0.30))
        if torso != 'neck':
            bell((0, 0.0, 1.95), (0.43, 0.33, 0.25))
            bell((0, -0.05, 1.80), (0.32, 0.30, 0.30))
        if torso in ('full', 'chest'):
            bell((0, -0.03, 1.52), (0.44, 0.38, 0.40))
        if torso == 'full':
            bell((0, -0.04, 1.06), (0.46, 0.42, 0.42))
            bell((0, 0.03, 0.62), (0.50, 0.42, 0.40))
            for s in (-1, 1):
                bell((0.27 * s, -0.10, 0.40), (0.23, 0.27, 0.25))
                bell((0.26 * s, -0.30, 0.10), (0.15, 0.24, 0.09))

        # arms: shoulder, upper arm and forearm, a family of their own
        self.arm_segs = []
        arms = pose.get('arms', {})
        if arms:
            ablob = Blob('OtterArms', res)
            for side, arm in arms.items():
                sh, el, wr = Vector(arm['shoulder']), Vector(arm['elbow']), Vector(arm['wrist'])
                r1, r2 = arm.get('r', (0.112, 0.092))
                ablob.cap(self.B(sh), self.B(el), r1)
                ablob.cap(self.B(el), self.B(wr), r2)
                ablob.ell(self.B(sh), (0.15, 0.14, 0.15), bq)
                self.arm_segs.append((np.array(self.B(sh)), np.array(self.B(el)), r1, False))
                self.arm_segs.append((np.array(self.B(el)), np.array(self.B(wr)), r2, True))

        self.head_mesh = hblob.mesh('OtterHead')
        self.body = bblob.mesh('OtterBody')
        parts = [(self.head_mesh, 'head'), (self.body, 'body')]
        if arms:
            parts.append((ablob.mesh('OtterArms'), 'arm'))
        for ob, kind in parts:
            smooth(ob, 0.5, 4)
            ob.data.shade_smooth()
        self.build_face()
        dg = bpy.context.evaluated_depsgraph_get()
        dg.update()
        trees = {ob.name: BVHTree.FromObject(ob, dg) for ob, kind in parts}
        for ob, kind in parts:
            others = [trees[o.name] for o, k in parts if o is not ob]
            self.paint_and_fur(ob, kind, others)
        for side, arm in arms.items():
            self.build_paw(side, arm)
        return self

    # ------------------------------------------------ face parts
    def build_face(self):
        ex = self.pose.get('expr', {})
        eyes = ex.get('eyes', {'R': 'open', 'L': 'open'})
        look = ex.get('look')
        HS = self.HS
        dg = bpy.context.evaluated_depsgraph_get()
        dg.update()
        self.bvh = BVHTree.FromObject(self.head_mesh, dg)
        self.eye_obs = []
        eye_m = eye_mat('Eye')
        eyes_coll = bpy.data.collections.get('Eyes') or bpy.data.collections.new('Eyes')
        if eyes_coll.name not in root.children:
            root.children.link(eyes_coll)
        for side, ec in self.eye_c.items():
            if eyes.get(side, 'open') != 'open':
                continue
            bm = bmesh.new()
            bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=32, radius=EYE_R * HS)
            eo = link_mesh('Eye' + side, bm, eye_m)
            eyes_coll.objects.link(eo)
            eo.location = self.H(ec)
            tgt = Vector(look) if look else self.cam_hint
            d = tgt - eo.location
            if 'glance' in ex:
                gx, gz = ex['glance']
                d = (self.hq @ Vector((gx, -1.0, gz))).normalized() * d.length
            eo.rotation_euler = d.to_track_quat('-Y', 'Z').to_euler()
            self.eye_obs.append(eo)
        self.points['eyeR'] = self.H(self.eye_c['R'])
        self.points['eyeL'] = self.H(self.eye_c['L'])
        self.points['face'] = self.H((0, -0.42, -0.02))

        # nose
        nb = Blob('Nose', 0.006)
        hq = self.hq

        def nell(c, semi, **kw):
            nb.ell(self.H(c), [v * HS for v in semi], hq, **kw)

        nell((0, -0.545, -0.01), (0.145, 0.09, 0.072))
        nell((0, -0.55, -0.07), (0.085, 0.075, 0.058))
        nell((0, -0.515, 0.03), (0.09, 0.07, 0.035))
        for s in (-1, 1):
            nell((0.058 * s, -0.622, -0.05), (0.026, 0.022, 0.015), neg=True)
        nose = nb.mesh('Nose')
        smooth(nose, 0.4, 3)
        nose.data.shade_smooth()
        nm, nt = new_mat('NoseMat')
        b = nt.nodes.get('Principled BSDF')
        set_in(b, 'Base Color', (*C['nose'], 1))
        set_in(b, 'Roughness', 0.32)
        set_in(b, 'Coat Weight', 0.35)
        set_in(b, 'Coat Roughness', 0.2)
        bump = nt.nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = 0.25
        vor = nt.nodes.new('ShaderNodeTexVoronoi')
        vor.inputs['Scale'].default_value = 160.0 / HS
        nt.links.new(vor.outputs['Distance'], bump.inputs['Height'])
        nt.links.new(bump.outputs['Normal'], b.inputs['Normal'])
        nose.data.materials.append(nm)
        self.nose = nose
        self.nose_c = np.array(self.H((0, -0.53, -0.02)))

        # lines on the surface: mouth, philtrum, closed eyes
        mouth = ex.get('mouth', {})
        smile = mouth.get('smile', 0.035)
        skew = mouth.get('skew', 0.0)
        wide = mouth.get('wide', 0.16)
        line_m = principled('LineMat', C['mouth'], 0.6)
        self.line_pts = []
        mpts = [(-wide, -0.222 + smile - skew), (-0.10, -0.25), (-0.045, -0.262), (0, -0.252),
                (0.045, -0.262), (0.10, -0.25), (wide, -0.222 + smile + skew)]
        self.surface_line('Mouth', mpts, 0.0095 * HS, line_m)
        self.surface_line('Philtrum', [(0, -0.125), (0, -0.19), (0, -0.252)], 0.008 * HS, line_m)
        for side, ec in self.eye_c.items():
            if eyes.get(side, 'open') == 'open':
                continue
            x0, z0 = ec[0], ec[2]
            arc = [(x0 + dx, z0 - 0.03 + 0.05 * (1 - (dx / 0.1) ** 2)) for dx in np.linspace(-0.1, 0.1, 11)]
            self.surface_line('Wink' + side, arc, 0.013 * HS, line_m)

        # whiskers
        wm = principled('Whisker', lin('#f6f1e8'), 0.35, Coat_Weight=0.5)
        cu = bpy.data.curves.new('Whiskers', 'CURVE')
        cu.dimensions = '3D'
        cu.bevel_depth = 1.0
        cu.bevel_resolution = 2
        for s in (-1, 1):
            for j, (sx, sz, dz) in enumerate([(0.12, -0.085, 0.10), (0.15, -0.115, 0.03), (0.155, -0.15, -0.04),
                                               (0.14, -0.18, -0.10), (0.11, -0.2, -0.16)]):
                p0 = self.surface_point(sx * s, sz)
                if p0 is None:
                    continue
                L = 0.42 + 0.06 * (j % 2)
                sp = cu.splines.new('POLY')
                n = 8
                sp.points.add(n - 1)
                for k in range(n):
                    t = k / (n - 1)
                    loc = Vector((s * (sx + 0.02 + L * t), -0.47 + 0.18 * t, sz + dz * t - 0.06 * t * t))
                    w = self.HM @ loc if k > 0 else p0
                    sp.points[k].co = (*w, 1)
                    sp.points[k].radius = 0.0042 * HS * (1 - 0.85 * t)
        wo = bpy.data.objects.new('Whiskers', cu)
        root.objects.link(wo)
        cu.materials.append(wm)

    def surface_point(self, x, z, lift=0.004):
        """Where a ray from the front of the head at head-local (x, z) meets the head."""
        o = self.HM @ Vector((x, -2.0, z))
        d = (self.hq @ Vector((0, 1, 0))).normalized()
        hit = self.bvh.ray_cast(o, d, 4.0 * self.HS)
        if hit[0] is None:
            return None
        return hit[0] + hit[1] * lift

    def surface_line(self, name, pts2d, r, mat):
        cu = bpy.data.curves.new(name, 'CURVE')
        cu.dimensions = '3D'
        cu.bevel_depth = r
        cu.bevel_resolution = 3
        cu.use_fill_caps = True
        sp = cu.splines.new('BEZIER')
        ws = [self.surface_point(x, z, 0.003) for x, z in pts2d]
        ws = [w for w in ws if w is not None]
        sp.bezier_points.add(len(ws) - 1)
        for bp, w in zip(sp.bezier_points, ws):
            bp.co = w
            bp.handle_left_type = bp.handle_right_type = 'AUTO'
        ob = bpy.data.objects.new(name, cu)
        root.objects.link(ob)
        cu.materials.append(mat)
        self.line_pts.extend([np.array(w) for w in ws])

    # ------------------------------------------------ colour regions and fur
    def materials(self):
        if not hasattr(self, '_mats'):
            self._mats = [attr_mat('Skin'), fur_mat('FurBrown', C['brown']), fur_mat('FurCream', C['cream'], root=0.75, tip=1.05),
                          fur_mat('FurDark', C['dark']), fur_mat('FurBrow', C['brow']), fur_mat('FurTuft', C['tuft'], root=0.7)]
        return self._mats

    def paint_and_fur(self, ob, kind, others):
        """Colour regions as vertex groups and a skin colour, then the five hair systems.
        No hair grows where this part sits inside another one."""
        HS = self.HS
        P = verts_np(ob)
        n = len(P)
        inside = np.zeros(n)
        for tree in others:
            for i, p in enumerate(P):
                v = Vector(p)
                loc, nrm, idx, dist = tree.find_nearest(v)
                if loc is not None and (v - loc).dot(nrm) < 0:
                    inside[i] = 1.0
        grow = 1.0 - inside

        ph = to_local(P, self.HM)
        pb = to_local(P, self.BM)
        zero = np.zeros(n)
        if kind == 'arm':
            dark = zero.copy()
            for a, b, r, fore in self.arm_segs:
                d, t = seg_dist(P, a, b)
                near = ss(r * 1.7, r * 1.2, d)
                shade = np.maximum(0.45, ss(0.0, 0.75, t)) if fore else 0.45 * ss(0.35, 1.0, t)
                dark = np.maximum(dark, near * shade)
            cream = zero
            head = zero
            browz = tuft = zero
            bare = np.ones(n)
            liner = zero
            length = np.ones(n) * 0.85
        else:
            # the face marks and the short face fur belong to the head part only
            head = np.zeros(n) if kind == 'body' else np.ones(n)
            ax = np.abs(ph[:, 0])
            # cream mask: muzzle, cheeks and chin up to the line of the eyes, a short blaze on
            # the bridge of the nose, the underside of the head
            edge = -0.01 - 0.03 * (ax / 0.45) ** 2
            face = ss(edge + 0.03, edge - 0.03, ph[:, 2]) * ss(0.16, -0.02, ph[:, 1])
            blaze = ss(0.05, 0.03, ax) * ss(-0.24, -0.33, ph[:, 1]) * ss(0.07, 0.02, ph[:, 2])
            under = ss(-0.12, -0.24, ph[:, 2]) * ss(0.25, 0.05, ph[:, 1])
            cream_h = np.maximum(np.maximum(face, blaze), under)
            # throat and chest: a strip down the front of the body; dark feet
            cream_b = ss(0.06, -0.12, pb[:, 1]) * ss(0.33, 0.22, np.abs(pb[:, 0])) * ss(0.25, 0.5, pb[:, 2])
            cream = np.maximum(cream_h * head, cream_b * (1 - head)) if kind == 'body' else cream_h
            dark = ss(0.24, 0.16, pb[:, 2]) if kind == 'body' else zero

            # bare skin round the eyes, at the nose and along the drawn lines
            bare = np.ones(n)
            liner = np.zeros(n)
            for side, ec in self.eye_c.items():
                de = np.linalg.norm(P - np.array(self.H(ec)), axis=1)
                if self.pose.get('expr', {}).get('eyes', {}).get(side, 'open') == 'open':
                    bare *= ss(EYE_R * HS * 1.02, EYE_R * HS * 1.18, de)
                    liner = np.maximum(liner, ss(EYE_R * HS * 1.16, EYE_R * HS * 1.02, de))
            dn = np.linalg.norm(P - self.nose_c, axis=1)
            bare *= ss(0.085 * HS, 0.13 * HS, dn)
            if self.line_pts:
                L = np.array(self.line_pts)
                dl = np.min(np.linalg.norm(P[:, None, :] - L[None, :, :], axis=2), axis=1)
                bare *= ss(0.012 * HS, 0.03 * HS, dl)
                liner = np.maximum(liner, ss(0.03 * HS, 0.012 * HS, dl))

            # soft brows and the lighter tuft on the crown
            browz = np.zeros(n)
            for side, ec in self.eye_c.items():
                bz = self.pose.get('expr', {}).get('brow', {}).get(side, (0.0, 0.0))[0]
                c = np.array([ec[0] * 1.02, -0.30, 0.215 + bz])
                q = (ph - c) / np.array([0.12, 0.12, 0.06])
                browz = np.maximum(browz, ss(1.0, 0.55, np.linalg.norm(q, axis=1)))
            browz *= head
            tuft = ss(0.28, 0.42, ph[:, 2]) * ss(0.2, 0.08, ax) * ss(0.26, 0.08, np.abs(ph[:, 1] - 0.02)) * head

            # fur length: short on the face, shortest round the eyes and on the muzzle
            length = np.ones(n) * (1 - 0.35 * head)
            front = ss(-0.12, -0.26, ph[:, 1]) * ss(0.2, 0.05, ph[:, 2]) * head
            length *= 1 - 0.45 * front
            for side, ec in self.eye_c.items():
                de = np.linalg.norm(P - np.array(self.H(ec)), axis=1)
                length *= 1 - 0.5 * ss(EYE_R * HS * 2.0, EYE_R * HS * 1.2, de)
            length = np.clip(length, 0.1, 1)

        brown = np.clip(1 - np.maximum(cream, dark), 0, 1)
        weights = {'brown': brown * bare * (1 - browz) * grow, 'cream': cream * bare * grow, 'dark': dark * bare * grow,
                   'brow': browz * bare * (1 - cream) * grow, 'tuft': tuft * bare * grow}
        for g, w in weights.items():
            set_group(ob, g, w)
        set_group(ob, 'len', length)

        # skin colour under the fur
        col = (np.array(C['brown_skin'])[None, :] * (1 - cream[:, None]) + np.array(C['cream_skin'])[None, :] * cream[:, None])
        col = col * (1 - dark[:, None]) + np.array(C['paw'])[None, :] * dark[:, None]
        col = col * (1 - liner[:, None]) + np.array(C['liner'])[None, :] * liner[:, None]
        ca = ob.data.color_attributes.new(name='Col', type='FLOAT_COLOR', domain='POINT')
        rgba = np.concatenate([col, np.ones((n, 1))], axis=1)
        ca.data.foreach_set('color', rgba.ravel())

        for m in self.materials():
            ob.data.materials.append(m)

        dens = self.pose.get('fur_density', 26000.0) * (0.12 if PREVIEW else 1.0)
        kids = 12 if PREVIEW else 40
        flen = self.pose.get('fur_len', 0.055)
        frad = self.pose.get('fur_r', 0.0022) * (1.6 if PREVIEW else 1.0)
        comb = Vector(self.pose.get('comb', (0, 0.9, -0.6)))
        specs = [('brown', 2, 1.0, flen, frad, kids, 0.15),
                 ('cream', 3, 1.0, flen * 0.8, frad * 0.9, kids, 0.12),
                 ('dark', 4, 1.0, flen * 0.7, frad, kids, 0.3),
                 ('brow', 5, 1.0, flen * 0.95, frad, kids, 0.45),
                 ('tuft', 6, 0.12, flen * 1.7, frad * 1.1, 8, 0.6)]
        seed0 = {'head': 1, 'body': 11, 'arm': 21}[kind]
        for k, (g, mi, dmul, L, R, ch, clump) in enumerate(specs):
            area = weighted_area(ob, weights[g])
            count = int(dens * dmul * area / ch)
            if count < 10:
                continue
            self.add_fur(ob, ob.name + '_' + g, mi, g, 'len' if g != 'tuft' else None, count, L, ch, R, comb, clump,
                         seed0 + k)

    def add_fur(self, ob, name, mat_index, dens_group, len_group, count, length, children, radius, comb, clump, seed):
        mod = ob.modifiers.new(name, 'PARTICLE_SYSTEM')
        psys = mod.particle_system
        ps = psys.settings
        ps.name = name
        ps.type = 'HAIR'
        ps.use_advanced_hair = True
        ps.count = count
        ps.hair_length = length
        ps.emit_from = 'FACE'
        ps.use_even_distribution = True
        ps.distribution = 'RAND'
        # With advanced hair the strand length is the emit velocity, so the comb is scaled
        # to give strands of about the asked length.
        v = Vector((0, 0, 1)) * 0 + Vector(comb)
        k = length / max(1e-6, math.sqrt(1.0 + v.length_squared))
        ps.normal_factor = k
        ps.object_align_factor = v * k
        ps.factor_random = 0.12 * k
        ps.hair_step = 5
        ps.render_step = 3
        ps.display_step = 2
        ps.child_type = 'INTERPOLATED'
        ps.child_percent = 2
        ps.rendered_child_count = children
        ps.clump_factor = clump
        ps.clump_shape = -0.25
        ps.roughness_1 = length * 0.06
        ps.roughness_1_size = 1.0
        ps.roughness_endpoint = length * 0.08
        ps.roughness_end_shape = 1.0
        ps.root_radius = 1.0
        ps.tip_radius = 0.12
        ps.radius_scale = radius
        ps.use_close_tip = True
        ps.material = mat_index
        psys.vertex_group_density = dens_group
        if len_group:
            psys.vertex_group_length = len_group
        psys.seed = seed

    # ------------------------------------------------ paws
    def build_paw(self, side, arm):
        wr = self.B(arm['wrist'])
        bq = self.BM.to_3x3()
        U = (bq @ Vector(arm['U'])).normalized()
        V = bq @ Vector(arm['V'])
        V = (V - U * V.dot(U)).normalized()
        W = U.cross(V)
        if (side == 'L') != bool(arm.get('mirror')):
            W = -W  # mirror so the back of each paw faces out
        s = arm.get('scale', 1.3)
        pose = arm.get('paw', 'relax')

        def P(u, v, w):
            return wr + (U * u + V * v + W * w) * s

        bm = bmesh.new()
        if arm.get('wrist_follow'):
            # the wrist runs back along the forearm, so a bent wrist stays inside the fur
            back = (self.B(arm['elbow']) - wr).normalized()
            capsule_bm(bm, wr + back * 0.09 * s, P(0.03, 0, 0), 0.060 * s, 0.064 * s)
        else:
            capsule_bm(bm, P(-0.10, 0, 0), P(0.02, 0, 0), 0.068 * s, 0.066 * s)
        ellipsoid_bm(bm, P(0.075, 0.0, 0.0), (U * 0.088 * s, V * 0.083 * s, W * 0.052 * s))
        curls = {'fist': (85, 95, 70), 'grip': (62, 78, 58), 'relax': (22, 28, 20), 'thumbup': (92, 100, 72),
                 'hold': (40, 50, 40), 'spread': (8, 10, 8)}[pose]
        tips = {}
        wrap = arm.get('wrap')
        if wrap:
            # Fingers follow arcs round the held object's axis (along V), so they close
            # round it whatever its size. The palm rests on one side of the object, the
            # fingers start at the knuckles and curl round the side the paw points to,
            # and the thumb comes round the other way.
            rp = wrap['rp']
            cu = wrap.get('u', 0.11) * s
            cw = -(0.052 * s + rp) if wrap.get('w') is None else wrap['w'] * s
            span = math.radians(wrap.get('span', 235))
            self.wrap_axis = getattr(self, 'wrap_axis', {})
            self.wrap_axis[side] = (wr + U * cu + W * cw, V)
            for i, v in enumerate((-0.058, -0.0195, 0.0195, 0.058)):
                r0 = (0.0235 - abs(v) * 0.05) * s
                K = P(0.125 - abs(v) * 0.2, v * 1.02, 0.0)
                C0 = wr + U * cu + W * cw + V * v * 1.02 * s
                R = rp + r0 * 0.95
                d = K - C0
                a0 = math.atan2(d.dot(W), d.dot(U))
                pts = [K]
                n = 8
                for j in range(1, n + 1):
                    a = a0 - span * (0.86 if abs(v) > 0.05 else 1.0) * j / n
                    pts.append(C0 + (U * math.cos(a) + W * math.sin(a)) * R)
                for j in range(len(pts) - 1):
                    capsule_bm(bm, pts[j], pts[j + 1], r0 * (1 - 0.03 * j), r0 * (1 - 0.03 * (j + 1)), 14)
                # knuckles: a bump on the outside of the curl at each of the two finger
                # joints, so the fingers bend at joints instead of curving like tubes. Only
                # for a tight wrap: on a short arc round a big bottle the bumps sit too close
                # together and the fingers look like strings of beads.
                for j in ((3, 6) if span >= math.radians(150) else ()):
                    out = pts[j] - C0
                    out = (out - V * out.dot(V)).normalized()
                    bmesh.ops.create_uvsphere(bm, u_segments=14, v_segments=7, radius=r0 * 0.74,
                                              matrix=Matrix.Translation(pts[j] + out * r0 * 0.46))
                tips['f%d' % i] = pts[-1]
            T = P(0.03, 0.075, -0.018)
            Ct = wr + U * cu + W * cw + V * 0.098 * s
            Rt = rp + 0.03 * s
            d = T - Ct
            at = math.atan2(d.dot(W), d.dot(U))
            pts = [T]
            for j in range(1, 6):
                a = at + math.radians(wrap.get('thumb_span', 115)) * j / 5
                pts.append(Ct + (U * math.cos(a) + W * math.sin(a)) * Rt)
            for j in range(len(pts) - 1):
                capsule_bm(bm, pts[j], pts[j + 1], 0.033 * s * (1 - 0.04 * j), 0.033 * s * (1 - 0.04 * (j + 1)), 14)
            tips['thumb'] = pts[-1]
        for i, v in enumerate(() if wrap else (-0.058, -0.0195, 0.0195, 0.058)):
            r0 = (0.0225 - abs(v) * 0.05) * s
            base = P(0.135 - abs(v) * 0.25, v * 1.02, 0.008)
            lens = [0.052, 0.04, 0.034]
            if abs(v) > 0.05:
                lens = [l * 0.82 for l in lens]
            phi = 0.0
            p = base
            for j, (Ls, c) in enumerate(zip(lens, curls)):
                phi += math.radians(c)
                d = (U * math.cos(phi) - W * math.sin(phi))
                q = p + d * Ls * s
                capsule_bm(bm, p, q, r0 * (1 - 0.06 * j), r0 * (1 - 0.06 * (j + 1)), 16)
                p = q
            tips['f%d' % i] = p
        # thumb
        tpose = arm.get('thumb')
        if tpose is None:
            tpose = {'thumbup': (U * -0.12 + V * 1.0).normalized(),
                     'grip': (U * 0.55 + V * 0.25 - W * 0.8).normalized(),
                     'fist': (U * 0.6 + V * 0.2 - W * 0.75).normalized(),
                     'hold': (U * 0.7 + V * 0.35 - W * 0.6).normalized(),
                     'relax': (U * 0.75 + V * 0.55 - W * 0.35).normalized(),
                     'spread': (U * 0.5 + V * 0.85).normalized()}[pose]
        else:
            tpose = (U * tpose[0] + V * tpose[1] + W * tpose[2]).normalized()
        if not wrap:
            tb = P(0.03, 0.075, -0.018)
            t1 = tb + tpose * 0.062 * s
            bend = -0.25 if pose == 'thumbup' else 0.35
            tdir2 = (tpose + (U if pose == 'thumbup' else -W) * bend).normalized()
            t2 = t1 + tdir2 * 0.05 * s
            capsule_bm(bm, tb, t1, 0.033 * s, 0.031 * s, 16)
            capsule_bm(bm, t1, t2, 0.031 * s, 0.027 * s, 16)
            tips['thumb'] = t2
        ob = link_mesh('Paw' + side, bm, None)
        remesh(ob, 0.0032 * s)
        smooth(ob, 0.5, 3)
        ob.data.shade_smooth()
        pm, nt = new_mat('PawMat' + side)
        b = nt.nodes.get('Principled BSDF')
        set_in(b, 'Base Color', (*C['paw'], 1))
        set_in(b, 'Roughness', 0.55)
        set_in(b, 'Sheen Weight', 0.6)
        set_in(b, 'Sheen Roughness', 0.4)
        set_in(b, 'Sheen Tint', (*lin('#9a7a68'), 1))
        bump = nt.nodes.new('ShaderNodeBump')
        bump.inputs['Strength'].default_value = 0.15
        noise = nt.nodes.new('ShaderNodeTexNoise')
        noise.inputs['Scale'].default_value = 300.0
        nt.links.new(noise.outputs['Fac'], bump.inputs['Height'])
        nt.links.new(bump.outputs['Normal'], b.inputs['Normal'])
        ob.data.materials.append(pm)
        # Dark fur over the wrist, so the paw comes out of the furry forearm instead of a
        # bare sleeve. It grows only behind the wrist, measured along the forearm: measured
        # along the paw, a raised thumb that leans back a little would get fur too.
        Pw = verts_np(ob)
        back = (self.B(arm['elbow']) - wr).normalized() if arm.get('wrist_follow') else -U
        wfur = ss(0.0, 0.04, (Pw - np.array(wr)) @ np.array(back) / s)
        set_group(ob, 'wrist', wfur)
        ob.data.materials.append(self.materials()[3])
        dens = self.pose.get('fur_density', 26000.0) * (0.12 if PREVIEW else 1.0)
        kids = 12 if PREVIEW else 40
        flen = self.pose.get('fur_len', 0.055)
        frad = self.pose.get('fur_r', 0.0022) * (1.6 if PREVIEW else 1.0)
        count = int(dens * weighted_area(ob, wfur) / kids)
        if count >= 10:
            self.add_fur(ob, 'PawFur' + side, 2, 'wrist', None, count, flen * 0.65, kids, frad,
                         Vector(self.pose.get('comb', (0, 0.9, -0.6))), 0.3, 31 if side == 'L' else 41)
        self.points['paw' + side] = wr
        for k, v in tips.items():
            self.points[side + '_' + k] = v
        self.paw_frames = getattr(self, 'paw_frames', {})
        self.paw_frames[side] = (wr, U, V, W, s)
        return ob

    def grip_point(self, side, u=0.085, v=0.0, w=-0.075):
        wr, U, V, W, s = self.paw_frames[side]
        return wr + (U * u + V * v + W * w) * s


# ---------------------------------------------------------------- props

def pen_model(name, L=1.0, r=0.06, label='GLP-1 PEN', sub='0.5 mg', band='#8f7cf2', capc='#d3d2dc', text=True,
              dose='0.5'):
    """A pen injector along +Z from the button (z=0) to the cap end (z=L). Returns its objects."""
    white = principled(name + 'White', lin('#f4f4f7'), 0.28, Coat_Weight=0.35, Coat_Roughness=0.15)
    bandm = principled(name + 'Band', lin(band), 0.35, Coat_Weight=0.3)
    capm = principled(name + 'Cap', lin(capc), 0.3, Coat_Weight=0.3)
    # a soft sheen: a mirror-like window shows the softbox as a hard grey bar across it
    win = principled(name + 'Window', lin('#22203a'), 0.3, Coat_Weight=0.35, Coat_Roughness=0.25)
    ink = principled(name + 'Ink', lin('#2a2350'), 0.5)
    obs = []
    obs.append(lathe(name + 'Button', [(0, 0.0), (0.42 * r, 0.0), (0.5 * r, 0.01 * L), (0.52 * r, 0.05 * L), (0, 0.05 * L)], 48, bandm))
    obs.append(lathe(name + 'Dial', [(0, 0.05 * L), (0.86 * r, 0.05 * L), (0.92 * r, 0.06 * L), (0.92 * r, 0.17 * L),
                                     (0.86 * r, 0.18 * L), (0, 0.18 * L)], 64, white))
    obs.append(lathe(name + 'Ring', [(0, 0.18 * L), (1.0 * r, 0.18 * L), (1.0 * r, 0.225 * L), (0, 0.225 * L)], 64, bandm))
    obs.append(lathe(name + 'Body', [(0, 0.225 * L), (r, 0.225 * L), (r, 0.70 * L), (0, 0.70 * L)], 72, white))
    obs.append(lathe(name + 'Cap', [(0, 0.70 * L), (1.03 * r, 0.70 * L), (1.03 * r, 0.96 * L), (0.95 * r, 0.99 * L),
                                    (0.6 * r, 1.0 * L), (0, 1.0 * L)], 72, capm))
    # dose window: a dark glossy panel that shows the dialled dose in white
    obs.append(cyl_patch(name + 'Win', 1.003 * r, 0.62, 0.245 * L, 0.355 * L, win))
    digits = principled(name + 'Digits', lin('#f6f4ff'), 0.3)
    t0 = text_mesh(name + 'Dose', dose, 0.72 * r, digits)
    wrap_text(t0, 1.008 * r, 0.30 * L, 0.0, True)
    obs.append(t0)
    if text:
        # two lines along the barrel, the name above the dose
        obs.append(lathe(name + 'Ring2', [(0, 0.672 * L), (1.002 * r, 0.672 * L), (1.002 * r, 0.70 * L), (0, 0.70 * L)], 72, bandm))
        t1 = text_mesh(name + 'Label', label, 0.75 * r, ink)
        wrap_text(t1, r, 0.525 * L, -0.28, True)
        obs.append(t1)
        t2 = text_mesh(name + 'Sub', sub, 0.55 * r, ink, bold=False)
        wrap_text(t2, r, 0.47 * L, 0.32, True)
        obs.append(t2)
    for o in obs:
        for poly in o.data.polygons:
            poly.use_smooth = True
    return obs


def group_to(obs, M):
    for o in obs:
        o.matrix_world = M @ o.matrix_world


def bottle_model(name, L=1.0, r=0.2):
    """A clear plastic water bottle along +Z, cap at z=L."""
    water = principled(name + 'Water', lin('#a3d1ff'), 0.07, Transmission_Weight=1.0, IOR=1.33)
    capm = principled(name + 'Cap', lin('#3f7fe8'), 0.35, Coat_Weight=0.4)
    prof = [(0, 0.0), (0.70 * r, 0.0), (0.86 * r, 0.006 * L), (0.95 * r, 0.02 * L), (0.99 * r, 0.04 * L)]
    # soft rings down the body, then a rounded shoulder into the neck
    z0, z1, rings = 0.06 * L, 0.62 * L, 7
    for k in range(97):
        z = z0 + (z1 - z0) * k / 96
        groove = 0.5 - 0.5 * math.cos(2 * math.pi * rings * (z - z0) / (z1 - z0))
        prof.append((r * (1.0 - 0.055 * groove), z))
    for k in range(1, 25):
        t = k / 24
        prof.append((r * (0.36 + 0.64 * (0.5 + 0.5 * math.cos(math.pi * t))), z1 + (0.845 * L - z1) * t))
    prof += [(0.36 * r, 0.875 * L), (0.47 * r, 0.878 * L), (0.47 * r, 0.893 * L), (0.36 * r, 0.896 * L), (0, 0.896 * L)]
    body = lathe(name + 'Body', prof, 96, water)
    cap = lathe(name + 'Cap', [(0, 0.894 * L), (0.43 * r, 0.894 * L), (0.44 * r, 0.985 * L), (0.40 * r, 1.0 * L), (0, 1.0 * L)], 48, capm)
    return [body, cap]


def vial_model(name, H=1.0, r=0.21):
    """A glass vial along +Z: filled glass body, metal crimp, lavender flip cap and a paper
    label with a lavender stripe and neutral text. flip= and stripe= recolour the cap and the
    stripe, and words= sets the label's three lines, split by |."""
    glass = principled(name + 'Glass', lin('#f6f4ff'), 0.02, Transmission_Weight=1.0, IOR=1.33)
    crimp = principled(name + 'Crimp', lin('#c9cbd6'), 0.22, Metallic=1.0)
    flip = principled(name + 'Flip', lin(opt('flip', '#7f5ee8')), 0.38, Coat_Weight=0.25, Coat_Roughness=0.15)
    paper = principled(name + 'Paper', lin('#fbfbfd'), 0.55)
    stripe = principled(name + 'Stripe', lin(opt('stripe', '#8f7cf2')), 0.45)
    ink = principled(name + 'Ink', lin('#2a2350'), 0.5)
    prof = [(0, 0.0), (0.9 * r, 0.0), (r, 0.03 * H), (r, 0.64 * H), (0.92 * r, 0.70 * H), (0.58 * r, 0.75 * H),
            (0.52 * r, 0.78 * H), (0, 0.78 * H)]
    g = lathe(name + 'Glass', prof, 72, glass)
    subsurf(g, 1)
    c1 = lathe(name + 'Crimp', [(0, 0.76 * H), (0.62 * r, 0.76 * H), (0.64 * r, 0.78 * H), (0.64 * r, 0.87 * H), (0, 0.87 * H)], 64, crimp)
    c2 = lathe(name + 'Flip', [(0, 0.87 * H), (0.7 * r, 0.87 * H), (0.72 * r, 0.89 * H), (0.7 * r, 0.97 * H), (0.6 * r, 1.0 * H), (0, 1.0 * H)], 64, flip)
    lab = lathe(name + 'Label', [(1.012 * r, 0.12 * H), (1.012 * r, 0.56 * H)], 96, paper)
    band = lathe(name + 'Stripe', [(1.016 * r, 0.12 * H), (1.016 * r, 0.185 * H)], 96, stripe)
    obs = [g, c1, c2, lab, band]
    words = opt('words', 'WEEKLY|DOSE|2 mL vial').split('|')
    for txt, size, z, bold in zip(words, (0.36, 0.36, 0.2), (0.455, 0.36, 0.265), (True, True, False)):
        t = text_mesh(name + txt, txt, size * r, ink, bold=bold)
        wrap_text(t, 1.016 * r, z * H, 0.0, False)
        obs.append(t)
    return obs


# ---------------------------------------------------------------- lights, camera, render

def look_at(ob, target):
    d = Vector(target) - ob.location
    ob.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


def add_area(name, pos, target, energy, size, color):
    ld = bpy.data.lights.new(name, 'AREA')
    ld.energy = energy
    ld.size = size
    ld.shape = 'DISK'
    ld.color = color
    lo = bpy.data.objects.new(name, ld)
    root.objects.link(lo)
    lo.location = Vector(pos)
    look_at(lo, target)
    return lo


# Rim lights for the otter scenes. Back light through the fur turns the crown and the sides
# pale while the face, which faces the camera, keeps the true brown, and the head then
# reads as a dark band across the eyes. A faint rim keeps the crown one even brown.
FUR_RIM = 0.12


def studio(center, scale=1.0, key=1.0, rim=1.0, glass_world=0.0):
    """glass_world brightens the world only for rays that have passed through a clear
    solid (two transmission events or more), so water in a bottle reads light against the
    pale board instead of dark. Hair scatters through a strand in one event, so the fur
    does not see it."""
    c = Vector(center)
    rim = opt('rim', rim)
    glass_world = opt('glass_world', glass_world)
    add_area('Key', c + Vector((-3.0, -4.2, 3.4)) * scale, c, 680 * scale ** 2 * key, 4.5 * scale, lin('#fff1e2'))
    add_area('Fill', c + Vector((4.6, -3.0, 1.0)) * scale, c, 380 * scale ** 2, 5.5 * scale, lin('#d8cfff'))
    add_area('Rim', c + Vector((2.8, 4.0, 3.2)) * scale, c, 1500 * scale ** 2 * rim, 3.2 * scale, lin('#ffffff'))
    add_area('Rim2', c + Vector((-3.2, 3.6, 2.0)) * scale, c, 800 * scale ** 2 * rim, 3.2 * scale, lin('#e9e2ff'))
    add_area('Under', c + Vector((0.5, -2.5, -3.5)) * scale, c, 160 * scale ** 2, 6 * scale, lin('#efe9ff'))
    w = bpy.data.worlds.new('World')
    scene.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes['Background']
    bg.inputs[0].default_value = (*lin('#e9e4ff'), 1)
    bg.inputs[1].default_value = 0.42
    if glass_world > 0:
        nt = w.node_tree
        lp = nt.nodes.new('ShaderNodeLightPath')
        gt = nt.nodes.new('ShaderNodeMath')
        gt.operation = 'GREATER_THAN'
        gt.inputs[1].default_value = 1.5
        nt.links.new(lp.outputs['Transmission Depth'], gt.inputs[0])
        k = nt.nodes.new('ShaderNodeMath')
        k.operation = 'MULTIPLY_ADD'
        k.inputs[1].default_value = glass_world
        k.inputs[2].default_value = 0.42
        nt.links.new(gt.outputs[0], k.inputs[0])
        nt.links.new(k.outputs[0], bg.inputs[1])


def camera(pos, target, lens=85.0, res=(1200, 1200)):
    cd = bpy.data.cameras.new('Cam')
    cd.lens = lens
    cd.sensor_width = 36
    cd.sensor_fit = 'AUTO'
    cam = bpy.data.objects.new('Cam', cd)
    root.objects.link(cam)
    cam.location = Vector(pos)
    look_at(cam, target)
    scene.camera = cam
    long_side = opt('res', 1100 if not PREVIEW else 520)
    k = long_side / max(res)
    scene.render.resolution_x = int(round(res[0] * k))
    scene.render.resolution_y = int(round(res[1] * k))
    scene.render.resolution_percentage = 100
    # a broad soft light by the lens, up and to the right, that lights only the eyes: it
    # gives them a big round catchlight without brightening the fur
    fwd = (Vector(target) - cam.location).normalized()
    right = fwd.cross(Vector((0, 0, 1))).normalized()
    up = right.cross(fwd)
    dist = (Vector(target) - cam.location).length
    eyes = bpy.data.collections.get('Eyes')
    if eyes is not None and len(eyes.objects):
        el = add_area('EyeLight', cam.location + up * dist * 0.16 + right * dist * 0.12, target,
                      opt('eyelight', 60000.0) * (dist / 6) ** 2, 0.6 * dist, (1, 1, 1))
        el.light_linking.receiver_collection = eyes
        # only its reflection counts, so the iris keeps its colour
        el.visible_diffuse = False
        el.visible_transmission = False
        el.visible_volume_scatter = False
    return cam


def render_settings(samples):
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = True
    scene.cycles.adaptive_threshold = 0.02 if not PREVIEW else 0.05
    scene.cycles.use_denoising = True
    scene.render.film_transparent = True
    scene.cycles.transmission_bounces = 12
    scene.cycles.transparent_max_bounces = 16
    scene.cycles.max_bounces = 12
    scene.cycles_curves.shape = 'THICK'
    scene.cycles_curves.subdivisions = 2
    vs = scene.view_settings
    vs.view_transform = 'AgX'
    for look in ('AgX - Medium High Contrast', 'Medium High Contrast'):
        try:
            vs.look = look
            break
        except TypeError:
            pass
    vs.exposure = opt('exposure', -0.15)
    s = scene.render.image_settings
    s.file_format = 'PNG'
    s.color_mode = 'RGBA'
    s.color_depth = '8'


TRIM_JS = r"""
const sharp = require('sharp');
const [raw, out, pts, opaque, bg] = process.argv.slice(1);
(async () => {
  const { data, info } = await sharp(raw).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const W = info.width, H = info.height;
  let x0 = W, y0 = H, x1 = -1, y1 = -1;
  if (opaque === '1') { x0 = 0; y0 = 0; x1 = W - 1; y1 = H - 1; }
  else for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (data[(y * W + x) * 4 + 3] > 3) {
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const m = opaque === '1' ? 0 : 2;
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m); x1 = Math.min(W - 1, x1 + m); y1 = Math.min(H - 1, y1 + m);
  const w = x1 - x0 + 1, h = y1 - y0 + 1;
  let img = sharp(raw).extract({ left: x0, top: y0, width: w, height: h });
  if (bg) {
    // an opaque picture: the render goes over a soft top-to-bottom gradient
    const [c0, c1] = bg.split(',');
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c0}"/><stop offset="1" stop-color="${c1}"/></linearGradient></defs><rect width="${w}" height="${h}" fill="url(#g)"/></svg>`;
    const fg = await img.png().toBuffer();
    img = sharp(Buffer.from(svg)).composite([{ input: fg }]).flatten();
  }
  await img.png({ compressionLevel: 9, adaptiveFiltering: true }).toFile(out);
  const p = JSON.parse(pts); const f = {};
  for (const [k, [px, py]] of Object.entries(p)) f[k] = [+((px - x0) / w).toFixed(4), +((py - y0) / h).toFixed(4)];
  console.log('RESULT ' + JSON.stringify({ out, size: [w, h], crop: [x0, y0, w, h], render: [W, H], points: f }));
})();
"""


def finish(points, opaque=False, bg=''):
    out = os.path.abspath(OUT or os.path.join(REPO, 'otter-' + SCENE + '.png'))
    raw = out[:-4] + '.raw.png'
    scene.render.filepath = raw
    # look=<point> zoom=<n>: a close look at one key point, for checking paws and props
    if opt('look', '') in points:
        cam = scene.camera
        look_at(cam, points[opt('look', '')])
        cam.data.lens *= opt('zoom', 4.0)
        scene.render.resolution_x = scene.render.resolution_y = opt('res', 800)
    bpy.ops.render.render(write_still=True)
    cam = scene.camera
    W, H = scene.render.resolution_x, scene.render.resolution_y
    px = {}
    for k, p in points.items():
        v = world_to_camera_view(scene, cam, Vector(p))
        px[k] = [v.x * W, (1 - v.y) * H]
    r = subprocess.run(['node', '-e', TRIM_JS, raw, out, json.dumps(px), '1' if opaque else '0', bg], cwd=REPO,
                       capture_output=True, text=True)
    print(r.stdout.strip() or r.stderr.strip())
    if not opt('keepraw', False):
        try:
            os.remove(raw)
        except OSError:
            pass
    if opt('keep', False):
        bpy.ops.wm.save_as_mainfile(filepath=out[:-4] + '.blend')
    print('done in %.1f s' % (time.time() - T0))


# ---------------------------------------------------------------- scenes

def arm_rest(side):
    s = -1 if side == 'R' else 1
    return {'shoulder': (0.36 * s, 0.0, 1.88), 'elbow': (0.44 * s, 0.04, 1.48), 'wrist': (0.40 * s, -0.02, 1.12),
            'U': (0.1 * s, -0.1, -1), 'V': (0, -1, 0), 'paw': 'relax'}


def scene_head(icon=False):
    # The head alone as a cut-out, or (icon) the head and shoulders filling a square over a
    # pale cream gradient, with the chest running off the bottom edge. Cream stands out on
    # the purple and lavender boards, where a lavender icon would sink into the board.
    pose = {'torso': 'chest' if icon else 'neck', 'body': {}, 'head': {'pitch': -2, 'roll': 0, 'yaw': 0},
            'expr': {'eyes': {'R': 'open', 'L': 'open'}, 'mouth': {'smile': 0.05, 'wide': 0.21},
                     'brow': {'R': (0.0, 6), 'L': (0.0, 6)}, 'cheek': {'R': 0.012, 'L': 0.012}},
            'fur_density': 60000.0, 'fur_r': 0.0015, 'fur_len': 0.036, 'res': 0.012}
    o = Otter(pose)
    hc = o.H((0, -0.1, 0.0))
    o.cam_hint = hc + Vector((0, -6, 0.2))
    o.build()
    if icon:
        camera(hc + Vector((0, -6.0, 0.25)), hc + Vector((0, 0, opt('cz', -0.16))), opt('lens', 128.0), (1000, 1000))
    else:
        camera(hc + Vector((0, -6.0, 0.25)), hc + Vector((0, 0, -0.05)), 85, (1000, 1000))
    studio(hc, 1.0, rim=FUR_RIM)
    render_settings(opt('samples', 96 if not PREVIEW else 24))
    finish({'face': o.points['face'], 'eyeR': o.points['eyeR'], 'eyeL': o.points['eyeL']}, opaque=icon,
           bg=opt('bg', '#fdf5de,#f2dfae') if icon else '')


def frame_to(z_axis, toward, center):
    """A matrix at center whose Z is z_axis and whose -Y faces the point toward."""
    z = Vector(z_axis).normalized()
    t = Vector(toward) - Vector(center)
    t = (t - z * t.dot(z)).normalized()
    y = -t
    x = y.cross(z).normalized()
    y = z.cross(x)
    return Matrix.Translation(Vector(center)) @ Matrix((x, y, z)).transposed().to_4x4()


def scene_wink():
    # The open eye glances to our left, toward the copy on the board, as in the reference.
    pose = {'torso': 'chest', 'body': {}, 'head': {'pitch': opt('hpitch', -3.0), 'roll': opt('hroll', -3.0), 'yaw': 4},
            'expr': {'eyes': {'R': 'closed', 'L': 'open'}, 'glance': (opt('gx', -0.6), opt('gz', -0.1)),
                     'mouth': {'smile': 0.055, 'skew': 0.03, 'wide': 0.2},
                     'brow': {'R': (-0.02, -4), 'L': (0.02, 10)}, 'cheek': {'R': 0.035, 'L': 0.01}},
            'fur_density': 60000.0, 'fur_r': 0.0015, 'fur_len': 0.038, 'res': 0.012}
    o = Otter(pose)
    hc = o.H((0, -0.1, 0.0))
    cam_pos = hc + Vector((0.15, -6.0, 0.1))
    o.cam_hint = cam_pos
    o.build()
    # a close-up: the whole head, cut through the neck at the bottom edge as on the board
    camera(cam_pos, hc + Vector((0, 0, opt('cz', -0.075))), opt('lens', 127.0), (1170, 1000))
    studio(hc, 1.0, rim=FUR_RIM)
    render_settings(opt('samples', 96 if not PREVIEW else 24))
    finish({'face': o.points['face'], 'eyeR': o.points['eyeR'], 'eyeL': o.points['eyeL']})


def scene_pen():
    # Body turned to our left, head back to us and tilted, the left paw (our right) holding
    # the pen upright in front of the chest: the back of the paw on the right of the pen,
    # the fingers across its front.
    rp = opt('rp', 0.055)
    pose = {'torso': 'full', 'body': {'yaw': opt('byaw', -30.0)},
            'head': {'pitch': -4, 'roll': opt('hroll', -10.0), 'yaw': opt('hyaw', 24.0)},
            'expr': {'eyes': {'R': 'open', 'L': 'open'}, 'glance': (opt('gx', 0.1), opt('gz', 0.03)),
                     'mouth': {'smile': 0.035, 'skew': 0.02, 'wide': 0.16},
                     'brow': {'R': (-0.025, -8), 'L': (0.015, 10)}, 'cheek': {'R': 0.012, 'L': 0.025}},
            # wx= and ex= move the paw holding the pen, and its elbow, across the body
            'arms': {'L': {'shoulder': (0.40, 0.02, 1.88), 'elbow': (opt('ex', 0.62), 0.14, 1.02), 'wrist': (opt('wx', 0.40), -0.32, 1.12),
                           'r': (0.13, 0.105), 'U': (0, -1, 0), 'V': (0.2, 0, 1), 'paw': 'grip', 'scale': opt('ps', 1.85),
                           'wrap': {'rp': rp, 'thumb_span': opt('tspan', 150.0)}, 'wrist_follow': True},
                     'R': arm_rest('R')},
            'fur_density': 42000.0, 'fur_r': 0.0019, 'fur_len': 0.036, 'res': 0.016}
    o = Otter(pose)
    tgt = o.B((0, 0, 1.8))
    cam_pos = Vector((tgt.x, tgt.y - 10.5, tgt.z + 0.3))
    o.cam_hint = cam_pos
    o.build()
    g, V = o.wrap_axis['L']
    top, bottom = 0.54, 0.46
    pen = pen_model('Pen', top + bottom, rp, band='#5b8def', text=False)
    group_to(pen, frame_to(-V, cam_pos, g + V * top))
    o.points['pen_top'] = g + V * top
    o.points['pen_bottom'] = g - V * bottom
    camera(cam_pos, tgt, 85, (1100, 2100))
    studio(tgt, 1.6, rim=FUR_RIM)
    render_settings(opt('samples', 96 if not PREVIEW else 24))
    finish({k: o.points[k] for k in ('face', 'eyeR', 'eyeL', 'pen_top', 'pen_bottom', 'pawL')})


def scene_thumbs():
    # Leaning in from the left: the body tips to our right, the head tilts the same way,
    # and the left arm (our right) reaches out with the thumb up and the curled fingers to us.
    pose = {'torso': 'full', 'body': {'yaw': opt('byaw', 15.0), 'roll': opt('broll', -18.0)},
            'head': {'pitch': -4, 'roll': opt('hroll', -8.0), 'yaw': opt('hyaw', -12.0)},
            'expr': {'eyes': {'R': 'open', 'L': 'open'}, 'mouth': {'smile': 0.055, 'skew': 0.01, 'wide': 0.17},
                     'brow': {'R': (0.01, 6), 'L': (0.015, 8)}, 'cheek': {'R': 0.02, 'L': 0.02}},
            'fur_density': 42000.0, 'fur_r': 0.0019, 'fur_len': 0.036, 'res': 0.016}
    o = Otter(pose)
    BMi = o.BM.inverted()
    R3 = BMi.to_3x3()
    sh = Vector((0.38, 0.0, 1.88))
    el_w = o.B(sh) + Vector((opt('ex', 0.12), -0.15, opt('ez', -0.42)))
    wr_w = el_w + Vector((opt('fx', 0.44), -0.10, opt('fz', 0.24)))
    pose['arms'] = {'L': {'shoulder': tuple(sh), 'elbow': tuple(BMi @ el_w), 'wrist': tuple(BMi @ wr_w), 'r': (0.12, 0.115),
                          'U': tuple(R3 @ Vector((1, -0.15, opt('uz', 0.25)))), 'V': tuple(R3 @ Vector((opt('vx', -0.12), 0, 1))),
                          'paw': 'thumbup', 'scale': opt('ps', 1.75), 'wrist_follow': True},
                    'R': arm_rest('R')}
    tgt = (o.H((0, 0, 0)) + wr_w) / 2 + Vector((-0.3, 0, -0.25))
    cam_pos = tgt + Vector((0.0, -9.0, 0.2))
    o.cam_hint = cam_pos
    o.build()
    camera(cam_pos, tgt, 85, (1600, 1700))
    studio(tgt, 1.4, rim=FUR_RIM)
    render_settings(opt('samples', 96 if not PREVIEW else 24))
    finish({k: o.points[k] for k in ('face', 'eyeR', 'eyeL', 'L_thumb', 'pawL')})


def hold_arm(o, side, at, axis, out, rp, s, shoulder, fore=0.40, drop=0.0, span=235.0, tspan=115.0):
    """An arm whose paw closes round an object. at and axis give a point on the object's
    axis and its direction, out the way from the axis to the back of the paw, all in the
    world. Returns the arm in body coordinates, with the elbow set back along the forearm."""
    BMi = o.BM.inverted()
    R3 = BMi.to_3x3()
    D = (R3 @ Vector(axis)).normalized()
    W = R3 @ Vector(out)
    W = (W - D * W.dot(D)).normalized()
    U = W.cross(D) if side == 'L' else D.cross(W)
    cu = 0.11 * s
    wr = BMi @ Vector(at) - U * cu + W * (0.052 * s + rp)
    el = wr - U * fore + Vector((0, 0, -drop))
    return {'shoulder': shoulder, 'elbow': tuple(el), 'wrist': tuple(wr), 'U': tuple(U), 'V': tuple(D),
            'paw': 'grip', 'scale': s, 'r': (0.12, 0.10), 'wrap': {'rp': rp, 'span': span, 'thumb_span': tspan},
            'wrist_follow': True}


def scene_drink():
    # Head tipped back and eyes shut, the bottle's neck at the mouth, both paws on it.
    pose = {'torso': 'full', 'body': {'yaw': opt('byaw', -50.0), 'pitch': -8},
            'head': {'pitch': opt('hpitch', -20.0), 'roll': opt('hroll', 10.0), 'yaw': opt('hyaw', 18.0)},
            'expr': {'eyes': {'R': 'closed', 'L': 'closed'}, 'mouth': {'smile': 0.045, 'wide': 0.15},
                     'brow': {'R': (0.015, 4), 'L': (0.015, 4)}, 'cheek': {'R': 0.035, 'L': 0.035}},
            'fur_density': 42000.0, 'fur_r': 0.0019, 'fur_len': 0.036, 'res': 0.016}
    o = Otter(pose)
    L, r = opt('bl', 1.05), opt('br', 0.24)
    D = Vector((opt('dx', 0.78), opt('dy', -0.25), opt('dz', 0.70))).normalized()
    tip = o.H((0, opt('my', -0.52), opt('mz', -0.27))) + D * 0.05
    base = tip - D * L
    s = 1.75
    pose['arms'] = {
        'L': hold_arm(o, 'L', base + D * opt('tl', 0.52) * L, D, Vector((opt('lx', 0.35), opt('ly', 0.35), -1.0)), r, s,
                      (0.38, 0.0, 1.88), fore=0.42, drop=0.15, span=opt('span', 50.0), tspan=opt('tspan', 50.0)),
        'R': hold_arm(o, 'R', base + D * opt('tr', 0.42) * L, D, Vector((opt('rx', -0.3), opt('ry', 0.5), 1.0)), r, s,
                      (-0.38, 0.0, 1.88), fore=0.42, drop=0.0, span=opt('span', 50.0), tspan=opt('tspan', 50.0)),
    }
    cam_c = (o.H((0, 0, 0)) + base) / 2
    cam_pos = cam_c + Vector((opt('cx', -0.75), -6.5, opt('cz', 1.0)))
    o.cam_hint = cam_pos
    o.build()
    bottle = bottle_model('Bottle', L, r)
    group_to(bottle, frame_to(D, cam_pos, base))
    o.points['bottle_base'] = base
    o.points['bottle_cap'] = tip
    camera(cam_pos, cam_c, 85, (1600, 1500))
    studio(cam_c, 1.5, rim=FUR_RIM, glass_world=1.6)
    render_settings(opt('samples', 96 if not PREVIEW else 24))
    finish({k: o.points[k] for k in ('face', 'eyeR', 'eyeL', 'bottle_base', 'bottle_cap', 'pawL', 'pawR')})


def prop_shot(center, size, res, elev=12.0, azim=0.0):
    """Camera, lights and render settings for a lone prop of about the given size."""
    c = Vector(center)
    d = size * 5.0
    e, a = math.radians(elev), math.radians(azim)
    cam_pos = c + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * d
    camera(cam_pos, c, 85, res)
    studio(c, size * 0.32)
    render_settings(opt('samples', 96 if not PREVIEW else 24))
    scene.cycles.film_transparent_glass = True
    return cam_pos


def scene_peninjector():
    # The pen rises to the right across the picture, as the corner prop does on the board:
    # button low on the left, cap high on the right, label and dose window to us. tilt=0
    # lays it flat across a wide picture.
    L, r = 1.0, 0.062
    pen = pen_model('Pen', L, r, label='GLP-1 PEN', sub='0.5 mg', band='#5b8def')
    c = Vector((0, 0, 0))
    # the cap end turns a little away from us, so the button end shows its face
    tilt, depth = math.radians(opt('tilt', 36.0)), math.radians(opt('depth', 20.0))
    axis = Vector((math.cos(tilt) * math.cos(depth), math.sin(depth), math.sin(tilt))).normalized()
    if tilt == 0:
        cam_pos = prop_shot(c, L, (1800, 700), elev=opt('elev', 20.0))
    else:
        cam_pos = prop_shot(c, L * 0.62, (1250, 1000), elev=opt('elev', 20.0))
    start = c - axis * (L / 2)
    group_to(pen, frame_to(axis, cam_pos, start))
    finish({'button': start, 'cap_end': start + axis * L, 'window': start + axis * 0.30 * L})


def scene_vial():
    # The vial leans with its cap to the right, as the corner vial does on the board. lean=0
    # stands it up.
    H, r = 1.0, 0.21
    vial = vial_model('Vial', H, r)
    lean = math.radians(opt('lean', 35.0))
    up = Vector((math.sin(lean), 0, math.cos(lean)))
    c = Vector((0, 0, 0))
    base = c - up * (H / 2)
    if lean == 0:
        cam_pos = prop_shot(c, H, (900, 1300), elev=opt('elev', 12.0))
    else:
        cam_pos = prop_shot(c, H * 0.9, (1150, 1250), elev=opt('elev', 12.0))
    group_to(vial, frame_to(up, cam_pos, base))
    finish({'cap_top': base + up * H, 'label': base + up * 0.36 * H, 'base': base})


SCENES = {'head': lambda: scene_head(False), 'icon': lambda: scene_head(True), 'wink': scene_wink,
          'pen': scene_pen, 'thumbs': scene_thumbs, 'drink': scene_drink,
          'peninjector': scene_peninjector, 'vial': scene_vial}

if __name__ == '__main__':
    fn = SCENES.get(SCENE)
    if fn is None:
        print('unknown scene', SCENE, 'known:', ', '.join(SCENES))
        sys.exit(1)
    fn()
