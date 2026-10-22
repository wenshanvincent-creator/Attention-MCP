"""Capture only the owned Linux desktop for login diagnosis; no input actions."""
from Xlib import X, display
from PIL import Image

connection=display.Display(':1')
try:
    screen=connection.screen()
    raw=screen.root.get_image(0,0,screen.width_in_pixels,screen.height_in_pixels,X.ZPixmap,0xffffffff)
    image=Image.frombytes('RGB',(screen.width_in_pixels,screen.height_in_pixels),raw.data,'raw','BGRX')
    image.save('/config/attention-filehelper/local-startup.png')
finally:
    connection.close()
