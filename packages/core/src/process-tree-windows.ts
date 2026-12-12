// Only wrap Zaovra's own direct PowerShell script. Persistent previews use their
// independent supervisor and never pass through ProcessTree.start.
export function ownedShell(command: string, args: readonly string[]) {
  if (!/(?:^|[\\/])(?:powershell|pwsh)(?:\.exe)?$/i.test(command) || args.at(-2) !== "-Command") return
  const script = args.at(-1)
  if (!script || !/^# ZAOVRA_SHELL_[a-f0-9]{32}:\r?\n/.test(script)) return

  // Join before evaluating any user code. Enumerating the process tree after Stop
  // can miss a child that starts between the snapshot and the death of its parent.
  return [...args.slice(0, -1), `${guard(process.pid)}\n${script}`]
}

// Use in-memory bindings on Windows PowerShell 5.1 and PowerShell 7. The owner
// is a live process handle, not a PID to look up again after the task starts.
const guard = (host: number) => `try {
 $null=& {
  $ErrorActionPreference='Stop'
  $owner=[Diagnostics.Process]::GetProcessById(${host})
  # A .NET callback can run while PowerShell waits for a native child. A script block needs a runspace.
  $expr=[Linq.Expressions.Expression]
  $quit=$expr::Call([Environment].GetMethod('Exit',[type[]]@([int])),[Linq.Expressions.Expression[]]@($expr::Constant(125)))
  $handler=$expr::Lambda([EventHandler],$quit,[Linq.Expressions.ParameterExpression[]]@($expr::Parameter([object]),$expr::Parameter([EventArgs]))).Compile()
  $owner.add_Exited($handler)
  $owner.EnableRaisingEvents=$true
  if($owner.HasExited -or $owner.StartTime -gt [Diagnostics.Process]::GetCurrentProcess().StartTime){[Environment]::Exit(125)}
  $null=[Runtime.InteropServices.GCHandle]::Alloc($owner)
  $name=[Reflection.AssemblyName]::new('TaskNative')
  if($PSVersionTable.PSEdition -eq 'Core'){
   $assembly=[Reflection.Emit.AssemblyBuilder]::DefineDynamicAssembly($name,[Reflection.Emit.AssemblyBuilderAccess]::Run)
  }else{
   $assembly=[AppDomain]::CurrentDomain.DefineDynamicAssembly($name,[Reflection.Emit.AssemblyBuilderAccess]::Run)
  }
  $type=$assembly.DefineDynamicModule('TaskNative').DefineType('TaskNative',[Reflection.TypeAttributes]::Public)
  function Import-Native([string]$name,[Type]$result,[Type[]]$parameters) {
   $method=$type.DefinePInvokeMethod($name,'kernel32.dll',[Reflection.MethodAttributes]'Public,Static,PinvokeImpl',[Reflection.CallingConventions]::Standard,$result,$parameters,[Runtime.InteropServices.CallingConvention]::Winapi,[Runtime.InteropServices.CharSet]::Unicode)
   $method.SetImplementationFlags($method.GetMethodImplementationFlags() -bor [Reflection.MethodImplAttributes]::PreserveSig)
  }
  Import-Native GetCurrentProcess ([IntPtr]) @()
  Import-Native CreateJobObjectW ([IntPtr]) @([IntPtr],[IntPtr])
  Import-Native SetInformationJobObject ([bool]) @([IntPtr],[int],[IntPtr],[uint32])
  Import-Native AssignProcessToJobObject ([bool]) @([IntPtr],[IntPtr])
  $null=$type.CreateType()
  $job=[TaskNative]::CreateJobObjectW([IntPtr]::Zero,[IntPtr]::Zero)
  $m=[Runtime.InteropServices.Marshal]
  $size=if([IntPtr]::Size -eq 8){144}else{112}
  $limits=$m::AllocHGlobal($size)
  try {
   $m::Copy([byte[]]::new($size),0,$limits,$size)
   # JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE, with one non-inheritable handle held until shell exit.
   $m::WriteInt32($limits,16,8192)
   if($job -eq [IntPtr]::Zero -or ![TaskNative]::SetInformationJobObject($job,9,$limits,$size) -or ![TaskNative]::AssignProcessToJobObject($job,[TaskNative]::GetCurrentProcess())){throw 'Cannot assign task job'}
  } finally { $m::FreeHGlobal($limits) }
 }
} catch { [Console]::Error.WriteLine('Task ownership failed: ' + $_.Exception.Message); exit 125 }`
