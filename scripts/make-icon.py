from pathlib import Path
from PIL import Image, ImageDraw

canvas = Image.new('RGBA', (512, 512))
draw = ImageDraw.Draw(canvas)
draw.rounded_rectangle((20, 20, 492, 492), radius=102, fill='#234b3d', outline='#436d5a', width=11)
vertices = [(256, 103), (390, 180), (390, 334), (256, 411), (122, 334), (122, 180), (256, 103)]
draw.line(vertices, fill='#eef6e4', width=20, joint='curve')
draw.line([(122, 180), (256, 257), (390, 180)], fill='#eef6e4', width=18, joint='curve')
draw.line([(256, 257), (256, 411)], fill='#eef6e4', width=18)
draw.line([(189, 142), (323, 219), (323, 313)], fill='#a8d58a', width=17, joint='curve')
destination = Path(__file__).resolve().parents[1] / 'resources' / 'icon.ico'
canvas.save(destination, sizes=[(16,16),(24,24),(32,32),(48,48),(64,64),(128,128),(256,256)])
