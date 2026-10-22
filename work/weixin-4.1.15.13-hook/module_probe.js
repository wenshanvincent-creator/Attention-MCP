const module = Process.getModuleByName('Weixin.dll');
send({stage:'module_verified', base:module.base.toString(), size:module.size, arch:Process.arch});
